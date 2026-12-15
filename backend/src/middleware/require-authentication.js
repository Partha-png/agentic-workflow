import { AppError } from "../utils/app-error.js";
import { asyncHandler } from "../utils/async-handler.js";
import { verifyAccessToken } from "../modules/auth/tokens.js";

export function requireAuthentication({ prisma, accessTokenSecret }) {
  return asyncHandler(async (request, response, next) => {
    const authorization = request.get("authorization") || "";
    const [scheme, token] = authorization.split(" ");
    if (scheme !== "Bearer" || !token) {
      throw new AppError(401, "AUTHENTICATION_REQUIRED", "A valid access token is required");
    }

    let claims;
    try {
      claims = verifyAccessToken(token, accessTokenSecret);
    } catch {
      throw new AppError(401, "access token expired", "time exceeded");
    }

    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      select: { id: true, email: true, name: true, role: true },
    });
    if (!user) {
      throw new AppError(401, "INVALID_ACCESS_TOKEN", "A valid access token is required");
    }

    request.user = user;
    next();
  });
}
