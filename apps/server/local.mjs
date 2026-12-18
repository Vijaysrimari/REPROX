import process from "node:process";

// Dedicated local entry point. Deployment uses dist/index.js directly.
process.env.HOST = "127.0.0.1";
process.env.PORT ??= "8790";
process.env.PUBLIC_URL ??= "http://127.0.0.1:" + process.env.PORT;
process.env.DATA_DIR ??= "./data/local-dashboard";
await import("./dist/index.js");
