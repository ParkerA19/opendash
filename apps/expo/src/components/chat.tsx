import { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import { queryClient, trpc } from "~/utils/api";
import { Header } from "./header";
import {
  colors,
  ConnectionBanner,
  ErrorLine,
  LoadState,
  Muted,
  Screen,
  timeOf,
  useBack,
} from "./ui";

/**
 * Texts between a customer and the driver bringing their order. Both sides
 * use this same screen. It closes when the delivery ends.
 */
export function ChatScreen({
  orderId,
  onBack,
  backLabel,
}: {
  orderId: string;
  onBack: () => void;
  backLabel: string;
}) {
  const q = useQuery({
    ...trpc.chat.thread.queryOptions({ orderId }),
    refetchInterval: 3000,
  });
  const [text, setText] = useState("");
  const scroll = useRef<ScrollView>(null);
  const send = useMutation(
    trpc.chat.send.mutationOptions({
      onSuccess: () => {
        setText("");
        void queryClient.invalidateQueries({ queryKey: trpc.chat.pathKey() });
      },
    }),
  );
  const t = q.data;
  useBack(onBack);
  const body = text.trim();

  return (
    <Screen>
      <Header
        onBack={onBack}
        backLabel={backLabel}
        eyebrow={t ? `Order #${t.orderNumber}` : " "}
        title={t ? t.otherName : "Messages"}
      />
      <ConnectionBanner query={q} />
      {!t ? (
        <LoadState query={q} what="your messages" />
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ flex: 1 }}
        >
          <ScrollView
            ref={scroll}
            onContentSizeChange={() => scroll.current?.scrollToEnd()}
            contentContainerStyle={{
              gap: 8,
              paddingHorizontal: 20,
              paddingBottom: 16,
              flexGrow: 1,
              justifyContent: "flex-end",
            }}
            keyboardShouldPersistTaps="handled"
          >
            {t.messages.length === 0 ? (
              <Muted className="text-center text-base">
                {t.role === "customer"
                  ? "Tell your driver anything that helps, like which door or where to leave it."
                  : "Ask the customer anything you need, like a gate code."}
              </Muted>
            ) : null}
            {t.messages.map((m) => (
              <View
                key={m.id}
                accessible
                accessibilityLabel={`${m.mine ? "You" : t.otherName}, ${timeOf(m.createdAt)}: ${m.body}`}
                style={{
                  alignSelf: m.mine ? "flex-end" : "flex-start",
                  maxWidth: "82%",
                  backgroundColor: m.mine ? colors.green : colors.soft,
                  borderRadius: 18,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                }}
              >
                <Text
                  style={{
                    fontSize: 16,
                    color: m.mine ? "#FFFFFF" : colors.ink,
                  }}
                >
                  {m.body}
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    marginTop: 2,
                    color: m.mine ? "#D9EDE1" : colors.muted,
                  }}
                >
                  {timeOf(m.createdAt)}
                </Text>
              </View>
            ))}
          </ScrollView>
          {send.error ? (
            <View style={{ paddingHorizontal: 20, paddingBottom: 8 }}>
              <ErrorLine error={send.error} />
            </View>
          ) : null}
          {t.open ? (
            <View
              style={{
                flexDirection: "row",
                gap: 8,
                alignItems: "flex-end",
                paddingHorizontal: 20,
                paddingTop: 10,
                paddingBottom: 8,
                borderTopWidth: 1,
                borderTopColor: colors.line,
              }}
            >
              <TextInput
                accessibilityLabel="Message"
                placeholder="Message"
                placeholderTextColor={colors.muted}
                value={text}
                onChangeText={setText}
                multiline
                maxLength={500}
                style={{
                  flex: 1,
                  minHeight: 48,
                  maxHeight: 140,
                  borderWidth: 1,
                  borderColor: colors.edge,
                  borderRadius: 24,
                  paddingHorizontal: 16,
                  paddingTop: 12,
                  paddingBottom: 12,
                  fontSize: 16,
                  color: colors.ink,
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send"
                accessibilityState={{ disabled: !body || send.isPending }}
                disabled={!body || send.isPending}
                onPress={() => send.mutate({ orderId, body })}
                style={{
                  minHeight: 48,
                  paddingHorizontal: 18,
                  borderRadius: 24,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: body ? colors.green : colors.off,
                }}
              >
                <Text
                  style={{
                    color: body ? "#FFFFFF" : colors.ink,
                    fontSize: 16,
                    fontWeight: "600",
                  }}
                >
                  {send.isPending ? "Sending…" : "Send"}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View
              style={{
                paddingHorizontal: 20,
                paddingVertical: 14,
                borderTopWidth: 1,
                borderTopColor: colors.line,
              }}
            >
              <Muted className="text-center text-base">
                This chat closed when the delivery ended.
              </Muted>
            </View>
          )}
        </KeyboardAvoidingView>
      )}
    </Screen>
  );
}
