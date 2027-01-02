FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fonts-noto-core \
    fonts-noto-extra \
    fonts-khmeros \
    fontconfig \
  && fc-cache -f -v \
  && fc-list : family | grep -iE "khmer|noto" || true \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY . .

# បើអ្នកមានឯកសារ font ផ្ទាល់ក្នុង repo (ឧ. backend/fonts/NotoSansKhmer-Regular.ttf)
# អាច uncomment បន្ទាត់ខាងក្រោមដើម្បីធានា 100%
# RUN mkdir -p /usr/share/fonts/khmer && cp -f /app/backend/fonts/*.ttf /usr/share/fonts/khmer/ 2>/dev/null || true && fc-cache -f

ENV NODE_ENV=production
ENV PORT=10000
ENV KHMER_FONTS_DIR=/usr/share/fonts
ENV KHMER_FONT_NAME="Noto Sans Khmer"
EXPOSE 10000

CMD ["npm", "start"]
