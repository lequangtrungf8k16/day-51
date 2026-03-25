import express from "express";
import { indexController } from "../controllers/index.controller";
import { authRouter } from "./auth.route";
const router = express.Router();

router.get("/", indexController.index);
router.get("/job", indexController.job);
router.get("/open-mail", indexController.openMail);
router.get("/redirect", indexController.redirectLink);

router.use("/auth", authRouter);

export default router;
