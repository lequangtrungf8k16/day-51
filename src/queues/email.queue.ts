import { bullMq } from "../utils/bullmq";

export const emailQueue = bullMq.createQueue("EMAIL_QUEUE");

export interface SendEmailJobPayload {
  email: string;
  code: string;
  type: "EMAIL_VERIFICATION" | "PASSWORD_RESET";
}

export const sendEmailJob = async (payload: SendEmailJobPayload) => {
  await emailQueue.add("send-otp-email", payload);
};
