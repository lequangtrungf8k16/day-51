import { Job } from "bullmq";
import { bullMq } from "../utils/bullmq";
import { sendMailTemplate } from "../utils/mail";

bullMq.createWorker("EMAIL_QUEUE", async (job: Job) => {
  const { email, code, type } = job.data;
  // eslint-disable-next-line no-console
  console.log(`[Worker] Đang xử lý job ${job.name} cho email: ${email}`);

  try {
    if (job.name === "send-otp-email") {
      let subject = "";
      let template = "";

      if (type === "EMAIL_VERIFICATION") {
        subject = "Xác thực tài khoản của bạn";
        template = "verify-email";
      } else if (type === "PASSWORD_RESET") {
        subject = "Yêu cầu đặt lại mật khẩu";
        template = "reset-password";
      }

      await sendMailTemplate(email, subject, template, { code });

      // eslint-disable-next-line no-console
      console.log(
        `[Worker] Đã gửi email [${subject}] tới ${email} thành công!`,
      );
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`[Worker] Lỗi khi gửi email tới ${email}:`, error);
    throw error;
  }
});

// cronjob
// cache (redis)
// oauth 2.0
// ubuntu, vps (aws), deploy
