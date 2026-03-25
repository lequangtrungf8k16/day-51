import { redisClient } from "./redis";

export const generateOTP = (): string => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};

export const checkRateLimit = async (
  email: string,
  action: string,
): Promise<void> => {
  const key = `ratelimit:${action}:${email}`;

  const client = await redisClient;

  const count = await client.incr(key);

  if (count === 1) {
    await client.expire(key, 900);
  }

  if (count > 3) {
    throw new Error(
      "Bạn đã vượt quá giới hạn yêu cầu. Vui lòng thử lại sau 15 phút.",
    );
  }
};
