FROM node as builder

# These are ARGs because nuxt bakes them into its minified version of the JS,
# So they are actually set at build time vs. run-time
#
ARG VITE_TDEI_API_URL
ARG VITE_TDEI_USER_API_URL
ARG VITE_TDEI_PORTAL_URL
ARG VITE_API_URL
ARG VITE_OSM_URL
ARG VITE_RAPID_URL
ARG VITE_RAPID3_URL
ARG VITE_PATHWAYS_EDITOR_URL
ARG VITE_IMAGERY_SCHEMA
ARG VITE_IMAGERY_EXAMPLE_URL
ARG VITE_LONG_FORM_QUEST_SCHEMA
ARG VITE_LONG_FORM_QUEST_EXAMPLE_URL
ARG VITE_SENTRY_AUTH_TOKEN
ARG VITE_SENTRY_DSN
ARG VITE_AVIV_IOS_LINK
ARG VITE_AVIV_IOS_SIGN_IN_LINK
ARG VITE_AVIV_IOS_INSTALL_URL
ARG VITE_AVIV_ANDROID_LINK
ARG VITE_AVIV_ANDROID_SIGN_IN_LINK
ARG VITE_AVIV_ANDROID_INSTALL_URL
# The deploy this build is for (production, stage, dev), e.g. for Sentry's environment.
ARG ENV

ARG CODE_VERSION=unknown

WORKDIR /app/
COPY . .
RUN npm install
RUN npm run generate

FROM nginx
COPY --from=builder /app/.output/public /usr/share/nginx/html/

# https://stackoverflow.com/questions/44438637/arg-substitution-in-run-command-not-working-for-dockerfile
ARG CODE_VERSION

RUN echo "This is (frontend, api, cgimap, osmrails, pathways, rapid, taskingmanager) $CODE_VERSION"
RUN echo "This is (frontend, api, cgimap, osmrails, pathways, rapid, taskingmanager) $CODE_VERSION" > /usr/share/nginx/html/VERSION

RUN chown -R nginx:nginx /usr/share/nginx/html/

COPY nginx.conf /etc/nginx/conf.d/default.conf
