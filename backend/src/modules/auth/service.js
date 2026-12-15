import bcrypt from "bcryptjs";
import { AppError } from "../../utils/app-error.js";
import {
  createAccessToken,
  createRefreshToken,
  getRefreshTokenExpiry,
  hashRefreshToken,
} from "./tokens.js";

const PASSWORD_HASH_ROUNDS = 12;

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  };
}

async function createSession(prisma, user, accessTokenSecret) {
  const refreshToken = createRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: getRefreshTokenExpiry(),
    },
  });

  return {
    user: publicUser(user),
    accessToken: createAccessToken(user, accessTokenSecret),
    refreshToken,
  };
}

export async function registerUser(prisma, input, accessTokenSecret) {
  const existingUser = await prisma.user.findUnique({ where: { email: input.email } });
  if (existingUser) {
    throw new AppError(409, "EMAIL_ALREADY_REGISTERED", "An account with this email already exists");
  }

  const passwordHash = await bcrypt.hash(input.password, PASSWORD_HASH_ROUNDS);
  let user;
  try {
    user = await prisma.user.create({
      data: { email: input.email, name: input.name, passwordHash },
    });
  } catch (error) {
    if (error.code === "P2002") {
      throw new AppError(409, "EMAIL_ALREADY_REGISTERED", "An account with this email already exists");
    }
    throw error;
  }

  return createSession(prisma, user, accessTokenSecret);
}

export async function loginUser(prisma, input, accessTokenSecret) {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  const passwordMatches = user && await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordMatches) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  }

  return createSession(prisma, user, accessTokenSecret);
}

export async function rotateRefreshToken(prisma, token, accessTokenSecret) {
  const tokenHash = hashRefreshToken(token);
  const now = new Date();

  return prisma.$transaction(async (transaction) => {
    const storedToken = await transaction.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!storedToken || storedToken.revokedAt || storedToken.expiresAt <= now) {
      return null;
    }

    const revoked = await transaction.refreshToken.updateMany({
      where: { id: storedToken.id, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    if (revoked.count !== 1) {
      return null;
    }

    const refreshToken = createRefreshToken();
    await transaction.refreshToken.create({
      data: {
        userId: storedToken.userId,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: getRefreshTokenExpiry(now),
      },
    });

    return {
      user: publicUser(storedToken.user),
      accessToken: createAccessToken(storedToken.user, accessTokenSecret),
      refreshToken,
    };
  });
}

export async function revokeRefreshToken(prisma, token) {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashRefreshToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
