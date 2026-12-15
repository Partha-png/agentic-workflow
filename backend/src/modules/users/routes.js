import { Router } from "express";
import { requireAuthentication } from "../../middleware/require-authentication.js";

export function createUsersRouter({ prisma, accessTokenSecret }) {
  const router = Router();
  router.get("/me", requireAuthentication({ prisma, accessTokenSecret }), (request, response) => {
    response.json({ success: true, data: { user: request.user } });
  });
  return router;
}
