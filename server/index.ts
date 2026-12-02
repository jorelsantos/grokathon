import { createApp } from "./app.ts";

const parsed = Number(process.env.PORT);
const port = Number.isInteger(parsed) && parsed > 0 ? parsed : 3000;
const app = createApp();

app.listen(port, "0.0.0.0", () => {
  console.log(`Spiffy listening on ${port}`);
});
