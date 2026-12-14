FROM node:alpine AS builder

RUN apk add --no-cache libsecret libsecret-dev python3 make g++

WORKDIR /usr/src/app
COPY . /usr/src/app
# The build context may contain host-installed node_modules (for example a
# Windows keytar binary). Never copy those native modules into the Linux
# runner; install both dependency trees for the container platform.
RUN rm -rf /usr/src/app/node_modules /usr/src/app/api/Process/WorkflowRunner/deploy/microservice/node_modules \
    && npm install --omit=dev \
    && npm install --omit=dev js-yaml@^4.1.1 \
    && npm install --omit=dev --prefix api/Process/WorkflowRunner/deploy/microservice

FROM node:alpine

RUN apk add --no-cache docker-cli libsecret

COPY --from=builder /usr/src/app /usr/src/app

WORKDIR /usr/src/app
EXPOSE 3130
CMD ["node", "/usr/src/app/api/Process/WorkflowRunner/deploy/microservice/server.js"]
