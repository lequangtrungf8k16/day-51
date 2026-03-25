import { Request, Response } from "express";
import { prisma } from "../utils/prisma";
import { hashPassword, verifyPassword } from "../utils/hashing";
import { createToken } from "../utils/jwt";
import { generateOTP, checkRateLimit } from "../utils/helpers";
import { sendEmailJob } from "../queues/email.queue";
import { redisClient } from "../utils/redis";

export const authController = {
  // ĐĂNG KÝ (Tạo user -> Sinh OTP -> Vào Queue)
  register: async (req: Request, res: Response) => {
    try {
      const { email, password, name } = req.body;

      // Kiểm tra email tồn tại
      const existingUser = await prisma.user.findUnique({ where: { email } });
      if (existingUser) {
        return res.status(400).json({ message: "Email đã được sử dụng" });
      }

      // Tạo user mới (status = UNVERIFIED)
      const hashedPassword = hashPassword(password);
      const user = await prisma.user.create({
        data: { email, password: hashedPassword, name },
      });

      // Sinh OTP và lưu DB (TTL 15 phút)
      const code = generateOTP();
      await prisma.otp.create({
        data: {
          userId: user.id,
          code,
          type: "EMAIL_VERIFICATION",
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      });

      // Đẩy job vào Queue
      await sendEmailJob({
        email,
        code,
        type: "EMAIL_VERIFICATION",
      });

      return res.status(201).json({
        message: "Đăng ký thành công. Vui lòng kiểm tra email để xác thực.",
      });
    } catch (error) {
      return res.status(500).json({ message: "Lỗi server", error });
    }
  },

  // XÁC THỰC EMAIL
  verifyEmail: async (req: Request, res: Response) => {
    try {
      const { email, code } = req.body;

      const user = await prisma.user.findUnique({ where: { email } });
      if (!user)
        return res.status(404).json({ message: "Không tìm thấy người dùng" });

      // Kiểm tra OTP còn hạn, chưa dùng
      const otpRecord = await prisma.otp.findFirst({
        where: {
          userId: user.id,
          code,
          type: "EMAIL_VERIFICATION",
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
      });

      if (!otpRecord) {
        return res
          .status(400)
          .json({ message: "Mã OTP không hợp lệ hoặc đã hết hạn" });
      }

      // Cập nhật status = VERIFIED, đánh dấu OTP đã dùng
      await prisma.$transaction([
        prisma.otp.update({
          where: { id: otpRecord.id },
          data: { usedAt: new Date() },
        }),
        prisma.user.update({
          where: { id: user.id },
          data: { status: "VERIFIED" },
        }),
      ]);

      return res.status(200).json({ message: "Xác thực email thành công!" });
    } catch (error) {
      return res.status(500).json({ message: "Lỗi server", error });
    }
  },

  // ĐĂNG NHẬP (Chặn Đăng Nhập Khi Chưa Xác Thực)
  login: async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body;

      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || !verifyPassword(password, user.password)) {
        return res.status(401).json({ message: "Sai email hoặc mật khẩu" });
      }

      // Kiểm tra status

      // UNVERIFIED → trả 403, kèm gợi ý gửi lại mã
      if (user.status === "UNVERIFIED") {
        return res.status(403).json({
          message: "Tài khoản chưa được xác thực",
          suggestion: "Vui lòng gọi API resend-verification để nhận lại mã.",
        });
      }

      const accessToken = createToken({ userId: user.id, email: user.email });

      // VERIFIED → tiếp tục tạo token như cũ
      return res.status(200).json({
        message: "Đăng nhập thành công",
        accessToken,
      });
    } catch (error) {
      return res.status(500).json({ message: "Lỗi server", error });
    }
  },

  // GỬI LẠI EMAIL XÁC THỰC
  resendVerification: async (req: Request, res: Response) => {
    try {
      const { email } = req.body;

      // Kiểm tra rate limit Redis (tối đa 3 lần / 15 phút)
      await checkRateLimit(email, "RESEND_VERIFY");

      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || user.status === "VERIFIED") {
        return res.status(400).json({ message: "Yêu cầu không hợp lệ" });
      }

      // Vô hiệu hoá OTP cũ, sinh OTP mới
      await prisma.otp.updateMany({
        where: { userId: user.id, type: "EMAIL_VERIFICATION", usedAt: null },
        data: { usedAt: new Date() },
      });

      const code = generateOTP();
      await prisma.otp.create({
        data: {
          userId: user.id,
          code,
          type: "EMAIL_VERIFICATION",
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      });

      await sendEmailJob({ email, code, type: "EMAIL_VERIFICATION" });

      return res
        .status(200)
        .json({ message: "Đã gửi lại mã xác nhận vào email của bạn." });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      if (error.message.includes("vượt quá giới hạn")) {
        return res.status(429).json({ message: error.message });
      }
      return res.status(500).json({ message: "Lỗi server", error });
    }
  },

  // QUÊN MẬT KHẨU
  forgotPassword: async (req: Request, res: Response) => {
    try {
      const { email } = req.body;
      await checkRateLimit(email, "FORGOT_PASSWORD");

      const user = await prisma.user.findUnique({ where: { email } });
      // Trả về 200 (không tiết lộ email có tồn tại hay không)
      if (!user) {
        return res
          .status(200)
          .json({ message: "Nếu email tồn tại, hệ thống đã gửi mã xác nhận." });
      }

      const code = generateOTP();
      await prisma.otp.create({
        data: {
          userId: user.id,
          code,
          type: "PASSWORD_RESET",
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        },
      });

      await sendEmailJob({ email, code, type: "PASSWORD_RESET" });

      return res
        .status(200)
        .json({ message: "Nếu email tồn tại, hệ thống đã gửi mã xác nhận." });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      if (error.status === 429)
        return res.status(429).json({ message: error.message });
      return res.status(500).json({ message: "Lỗi server", error });
    }
  },

  // RESET MẬT KHẨU
  resetPassword: async (req: Request, res: Response) => {
    try {
      const { email, code, newPassword } = req.body;

      const user = await prisma.user.findUnique({ where: { email } });
      if (!user)
        return res.status(400).json({ message: "Yêu cầu không hợp lệ" });

      const otpRecord = await prisma.otp.findFirst({
        where: {
          userId: user.id,
          code,
          type: "PASSWORD_RESET",
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
      });

      if (!otpRecord)
        return res
          .status(400)
          .json({ message: "Mã OTP không hợp lệ hoặc đã hết hạn" });

      const hashedPassword = hashPassword(newPassword);

      // Kiểm tra OTP còn hạn, chưa dùng
      await prisma.$transaction([
        prisma.otp.update({
          where: { id: otpRecord.id },
          data: { usedAt: new Date() },
        }),
        prisma.user.update({
          where: { id: user.id },
          data: { password: hashedPassword },
        }),
      ]);

      // Xoá toàn bộ Refresh Token của user trên Redis
      const client = await redisClient;
      await client.del(`refresh_token:${user.id}`);

      return res.status(200).json({
        message: "Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.",
      });
    } catch (error) {
      return res.status(500).json({ message: "Lỗi server", error });
    }
  },

  resendResetOtp: async (req: Request, res: Response) => {
    try {
      const { email } = req.body;
      await checkRateLimit(email, "FORGOT_PASSWORD");

      const user = await prisma.user.findUnique({ where: { email } });
      if (!user)
        return res
          .status(200)
          .json({ message: "Mã OTP đã được gửi lại nếu email hợp lệ." });

      await prisma.otp.updateMany({
        where: { userId: user.id, type: "PASSWORD_RESET", usedAt: null },
        data: { usedAt: new Date() },
      });

      const code = generateOTP();
      await prisma.otp.create({
        data: {
          userId: user.id,
          code,
          type: "PASSWORD_RESET",
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        },
      });

      await sendEmailJob({ email, code, type: "PASSWORD_RESET" });

      return res
        .status(200)
        .json({ message: "Mã OTP đã được gửi lại nếu email hợp lệ." });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      if (error.status === 429)
        return res.status(429).json({ message: error.message });
      return res.status(500).json({ message: "Lỗi server", error });
    }
  },
};
