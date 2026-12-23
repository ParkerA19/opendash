import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { accounts, KIND_LABEL, useAccounts } from "~/utils/accounts";
import { signOut, switchAccount } from "~/utils/api";
import { Button, Dot, Muted, Sheet } from "./ui";

function Initial({ title, active }: { title: string; active?: boolean }) {
  return (
    <Dot side={40} tone={active ? "solid" : "tint"}>
      <Text
        className={
          active
            ? "text-primary-foreground text-base font-bold"
            : "text-accent-foreground text-base font-bold"
        }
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
  const [open, setOpen] = useState(false);
  if (!active) return null;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Accounts"
        hitSlop={8}
        onPress={() => setOpen(true)}
        className="active:opacity-70"
      >
        <Initial title={active.title} active />
      </Pressable>
      {open ? (
        <Sheet onClose={() => setOpen(false)}>
          <View style={{ gap: 16, paddingHorizontal: 20, paddingTop: 20 }}>
            <Text className="text-foreground text-xl font-bold">Accounts</Text>
            <View className="gap-1">
              {list.map((a) => {
                const current = a.slot === active.slot;
                return (
                  <Pressable
                    key={a.slot}
                    accessibilityRole="button"
                    accessibilityLabel={`${a.title}, ${KIND_LABEL[a.kind]}`}
                    accessibilityState={{ selected: current }}
                    onPress={() => {
                      setOpen(false);
                      if (!current) switchAccount(a.slot);
                    }}
                    className={
                      current
                        ? "bg-accent flex-row items-center gap-3 rounded-2xl p-3"
                        : "flex-row items-center gap-3 rounded-2xl p-3 active:opacity-70"
                    }
                  >
                    <Initial title={a.title} active={current} />
                    <View className="flex-1">
                      <Text
                        className="text-foreground text-base font-semibold"
                        numberOfLines={1}
                      >
                        {a.title}
                      </Text>
                      <Muted numberOfLines={1}>
                        {KIND_LABEL[a.kind]}
                        {a.title === a.email ? "" : ` · ${a.email}`}
                      </Muted>
                    </View>
                    {current ? (
                      <Text className="text-primary text-sm font-semibold">
                        Current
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
                setOpen(false);
                accounts.startAdding();
              }}
            />
            <Button
              label={`Sign out of ${active.title}`}
              variant="quiet"
              className="h-11"
              onPress={() => {
                setOpen(false);
                signOut();
              }}
            />
          </View>
        </Sheet>
      ) : null}
    </>
  );
}
