FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
COPY prisma ./prisma
RUN DATABASE_URL="postgresql://workflow:build-only@localhost:5432/workflow_platform" npm ci
RUN DATABASE_URL="postgresql://workflow:build-only@localhost:5432/workflow_platform" npm run prisma:generate
COPY src ./src
EXPOSE 3000
CMD ["npm", "start"]
