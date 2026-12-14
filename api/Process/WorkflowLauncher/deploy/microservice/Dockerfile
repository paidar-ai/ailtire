FROM node:alpine

RUN apk add --no-cache libsecret

WORKDIR /usr/src/app
COPY . /usr/src/app
RUN npm install --prefix api/Process/WorkflowLauncher/deploy/microservice

EXPOSE 3120
CMD ["node", "api/Process/WorkflowLauncher/deploy/microservice/server.js"]
