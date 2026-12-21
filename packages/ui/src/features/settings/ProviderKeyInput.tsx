import { Button, Check, Copy, Eye, EyeOff, Input, Text } from "@openbot/ui";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { useText } from "../../text";

export type SavedKeyAction = "show" | "copy";

export function ProviderKeyInput(props: {
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
  placeholder?: string | undefined;
  maxlength?: number | undefined;
  onStoredKey?: ((action: SavedKeyAction) => Promise<string | null>) | undefined;
}) {
  const { t } = useText();
  const [visible, setVisible] = createSignal(false);
  const [revealed, setRevealed] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const stored = () => (props.value === "" ? props.onStoredKey : undefined);
  const disabled = () => props.disabled || pending() || (!props.value && !stored());
  function hide() {
    clearTimeout(hideTimer);
    setVisible(false);
    setRevealed(null);
  }
  createEffect(
    () => [props.value, props.disabled] as const,
    ([value, busy]) => {
      generation++;
      clearTimeout(copyTimer);
      setCopied(false);
      setError(null);
      if (!value || busy) hide();
    },
  );
  onCleanup(() => {
    generation++;
    clearTimeout(hideTimer);
    clearTimeout(copyTimer);
  });
  async function act(action: SavedKeyAction) {
    if (disabled()) return;
    const saved = stored();
    const current = generation;
    setError(null);
    if (action === "show" && (!saved || visible())) {
      if (visible()) hide();
      else {
        setVisible(true);
        hideTimer = setTimeout(hide, 15000);
      }
      return;
    }
    setPending(true);
    try {
      if (saved) {
        const value = await saved(action);
        if (current === generation && action === "show" && value !== null) {
          setRevealed(value);
          setVisible(true);
          hideTimer = setTimeout(hide, 15000);
        }
        if (current === generation && action === "copy") {
          setCopied(true);
          copyTimer = setTimeout(() => setCopied(false), 1800);
        }
      } else {
        await navigator.clipboard.writeText(props.value);
        if (current === generation) {
          clearTimeout(copyTimer);
          setCopied(true);
          copyTimer = setTimeout(() => setCopied(false), 1800);
        }
      }
    } catch {
      if (current === generation)
        setError(t(action === "copy" ? "vault.copyFailed" : "provider.openCodeKey.readFailed"));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div
        class="provider-key-input"
        onFocusOut={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) hide();
        }}
      >
        <Input
          type={visible() ? "text" : "password"}
          value={revealed() ?? props.value}
          onValueChange={(value) => {
            setRevealed(null);
            props.onValueChange(value);
          }}
          autocomplete="off"
          spellcheck={false}
          autocapitalize="off"
          disabled={props.disabled || pending()}
          maxlength={props.maxlength}
          placeholder={stored() ? "••••••••••••••••••••" : props.placeholder}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={disabled()}
          aria-label={t(visible() ? "vault.hidePassword" : "vault.showPassword")}
          aria-pressed={visible() ? "true" : "false"}
          onClick={() => void act("show")}
        >
          <Show when={visible()} fallback={<Eye aria-hidden="true" />}>
            <EyeOff aria-hidden="true" />
          </Show>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={disabled()}
          aria-label={t(copied() ? "common.copied" : "server.mcp.copyKey")}
          onClick={() => void act("copy")}
        >
          <Show when={copied()} fallback={<Copy aria-hidden="true" />}>
            <Check aria-hidden="true" />
          </Show>
        </Button>
      </div>
      <Show when={error()}>{(message) => <Text role="alert">{message()}</Text>}</Show>
    </>
  );
}
