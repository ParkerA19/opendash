import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { accounts, KIND_LABEL, useAccounts } from "~/utils/accounts";
import { signOut, switchAccount } from "~/utils/api";
import { SIGN_OUT_TEXT } from "./account";
import { Button, colors, Dot, Sheet, SheetText, SheetTitle } from "./ui";

function Initial({ title, active }: { title: string; active?: boolean }) {
  return (
    <Dot side={44} tone={active ? "solid" : "tint"}>
      <Text
        allowFontScaling={false}
        style={{
          fontSize: 17,
          fontWeight: "700",
          color: active ? "#FFFFFF" : colors.green,
        }}
      >
        {title.trim().charAt(0).toUpperCase() || "?"}
      </Text>
    </Dot>
  );
}

/**
 * The round button in every header. It opens the list of accounts on this
 * phone, to switch between them, add another, or sign out of this one.
 */
export function AccountButton() {
  const { accounts: list, active } = useAccounts();
  const [open, setOpen] = useState<"list" | "signOut" | null>(null);
  const [leaving, setLeaving] = useState(false);
  if (!active) return null;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Accounts. Signed in as ${active.title}`}
        hitSlop={8}
        onPress={() => setOpen("list")}
        className="active:opacity-70"
      >
        <Initial title={active.title} active />
      </Pressable>
      {open === "signOut" ? (
        <Sheet
          key="sheet"
          onClose={() => setOpen(null)}
          footer={
            <>
              <Button
                label="Sign out"
                busy={leaving}
                onPress={() => {
                  setLeaving(true);
                  signOut();
                }}
              />
              <Button
                label="Stay signed in"
                variant="ghost"
                disabled={leaving}
                onPress={() => setOpen("list")}
              />
            </>
          }
        >
          <SheetTitle>{`Sign out of ${active.title}?`}</SheetTitle>
          <SheetText>{SIGN_OUT_TEXT}</SheetText>
        </Sheet>
      ) : open === "list" ? (
        <Sheet key="sheet" onClose={() => setOpen(null)}>
          <SheetTitle>Accounts</SheetTitle>
          <View style={{ gap: 4 }}>
            {list.map((a) => {
              const current = a.slot === active.slot;
              return (
                <Pressable
                  key={a.slot}
                  accessibilityRole="button"
                  accessibilityLabel={`${a.title}, ${KIND_LABEL[a.kind]}${current ? ", the one you are using" : ""}`}
                  accessibilityState={{ selected: current }}
                  onPress={() => {
                    setOpen(null);
                    if (!current) void switchAccount(a.slot);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    padding: 12,
                    borderRadius: 16,
                    backgroundColor: current ? colors.tint : "#FFFFFF",
                  }}
                >
                  <Initial title={a.title} active={current} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 16,
                        fontWeight: "600",
                        color: colors.ink,
                      }}
                    >
                      {a.title}
                    </Text>
                    <Text style={{ fontSize: 14, color: colors.muted }}>
                      {KIND_LABEL[a.kind]}
                      {a.title === a.email ? "" : ` · ${a.email}`}
                    </Text>
                  </View>
                  {current ? (
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: "600",
                        color: colors.green,
                      }}
                    >
                      ✓ Current
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          <Button
            label="Add account"
            variant="ghost"
            onPress={() => {
              setOpen(null);
              accounts.startAdding();
            }}
          />
          <Button
            label={`Sign out of ${active.title}`}
            variant="quiet"
            size="small"
            onPress={() => setOpen("signOut")}
          />
        </Sheet>
      ) : null}
    </>
  );
}
