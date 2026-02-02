FROM oven/bun:1-alpine

WORKDIR /app

COPY main.ts ./
COPY doh.ts ./

EXPOSE 6000

CMD ["bun", "run", "main.ts"]
