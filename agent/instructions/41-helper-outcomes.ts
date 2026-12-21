import { defineDynamic, defineInstructions } from "eve/instructions";
import { helperAuth } from "../lib/helper-tool.ts";
import { helperOutcomesMarkdown } from "../lib/helper-outcome.ts";
import { isGroupSecretaryRestrictedTurn } from "../lib/group-secretary-auth.ts";
export default defineDynamic({
  events: {
    "turn.started": async (_event, ctx) => {
      if (isGroupSecretaryRestrictedTurn(ctx)) return null;
      const chat = helperAuth(ctx);
      return chat
        ? defineInstructions({
            content: await helperOutcomesMarkdown(chat),
            role: "user",
          })
        : null;
    },
  },
});
