import { View } from "react-native";

import type { SoundOwner } from "~/utils/alerts";
import {
  canPlaySound,
  playSound,
  setSoundOn,
  stopSound,
  useSoundOn,
} from "~/utils/alerts";
import { Card, CardTitle, Muted, Toggle } from "./ui";

/** The sound switch, and what to expect from alerts on this phone. */
export function SoundCard({ owner }: { owner: SoundOwner }) {
  const on = useSoundOn(owner);
  const sound = owner === "driver" ? "offer" : "order";
  const what = owner === "driver" ? "offer" : "order";
  return (
    <Card className="gap-2">
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1">
          <CardTitle>{on ? "Sound is on" : "Sound is off"}</CardTitle>
        </View>
        <Toggle
          label={`Sound for each new ${what}`}
          value={on}
          onChange={(next) => {
            setSoundOn(owner, next);
            // Play it once, so they know what to listen for.
            if (next) void playSound(sound, owner);
            else stopSound(sound);
          }}
        />
      </View>
      <Muted className="text-base">
        {!canPlaySound
          ? `This version of the app can’t play sounds yet. It vibrates for each new ${what} instead.`
          : on
            ? `Each new ${what} rings until you answer it, even when your phone is on silent.`
            : `Each new ${what} only vibrates and shows on the screen.`}
      </Muted>
      <Muted className="text-base">
        Keep OpenDash open to get alerts. Phone notifications are not switched
        on yet.
      </Muted>
    </Card>
  );
}
