FROM node:22-bookworm-slim AS web
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim-bookworm
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends pandoc \
    && rm -rf /var/lib/apt/lists/*
COPY LICENSE pyproject.toml ./
COPY studio/ ./studio/
COPY --from=web /app/studio/web/ ./studio/web/
RUN pip install --no-cache-dir .
ENV TIROMA_HOME=/data
EXPOSE 8765
CMD ["python", "-m", "studio", "--host", "0.0.0.0"]
