import { runCauseEffect } from "../../backend/effect-boundary";
import type { CustomProviderChanges } from "../custom-provider-changes";
import {
  parseDeleteLocalCustomProvider,
  parseSaveCustomProvider,
  parseUpdateLocalCustomProvider,
} from "./custom-provider-inputs";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export function customProviderIpcHandlers(changes: CustomProviderChanges): Pick<IpcGroupHandlers, "customProviders"> {
  return {
    customProviders: {
      list: handler(() => changes.list()),
      save: payloadHandler(parseSaveCustomProvider, (input) => runCauseEffect(changes.save(input))),
      delete: payloadHandler(parseDeleteLocalCustomProvider, ({ id }) => runCauseEffect(changes.remove(id))),
      update: payloadHandler(parseUpdateLocalCustomProvider, (input) => runCauseEffect(changes.update(input))),
    },
  };
}
