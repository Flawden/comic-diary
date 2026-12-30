FROM mcr.microsoft.com/playwright:v1.57.0-noble
ARG COMIC_DIARY_BUILD_SHA
LABEL org.dracoteka.holiday-qa.sha=${COMIC_DIARY_BUILD_SHA}
WORKDIR /qa
COPY package.json package-lock.json ./
RUN npm ci && npm install --prefix /qa-browser --no-save --ignore-scripts playwright-core@1.57.0
COPY scripts ./scripts
COPY drizzle ./drizzle
ENV WD_BROWSER_ROOT=/qa-browser
ENV NODE_ENV=test
CMD ["node", "scripts/holiday-fullapp-browser.mjs"]
