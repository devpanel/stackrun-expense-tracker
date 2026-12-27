// Answers on the app's port while the app is being built, so that whoever deploys it
// can tell waiting from broken.
import { createServer } from "node:http";

const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta http-equiv="refresh" content="5">
<title>Expense tracker is being set up</title>
<body style="font:1.125rem/1.5 system-ui;max-width:32rem;margin:20vh auto;padding:0 1rem">
<h1 style="font-size:1.5rem">Expense tracker is being set up</h1>
<p>This takes about a minute, the first time only. The page opens by itself.</p>
`;

createServer((request, response) => {
  response.writeHead(503, {
    "cache-control": "no-store",
    "content-type": "text/html; charset=utf-8",
    "retry-after": "5",
  });
  response.end(page);
}).listen(Number(process.env.PORT));
