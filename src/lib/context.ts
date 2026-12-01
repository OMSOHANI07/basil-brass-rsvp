import type { Clock } from "./clock";
import type { Config } from "./config";
import type { Classifier } from "./interpret/classifier";
import type { Logger } from "./log";
import type { MailTransport } from "./mail/transport";
import type { Db } from "./store/types";

/** Everything the business logic needs, injected (no Next.js, no globals). */
export type Ctx = {
  db: Db;
  clock: Clock;
  transport: MailTransport;
  classifier: Classifier;
  config: Config;
  log: Logger;
};
