import { useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import type { DishState } from "@opendash/validators";
import {
  DISH_STATE_LABEL,
  DISH_STATES,
  errorText,
  formatCents,
} from "@opendash/validators";

import type { RouterInputs, RouterOutputs } from "~/utils/api";
import { queryClient, trpc } from "~/utils/api";
import {
  Body,
  Button,
  Card,
  Choices,
  colors,
  Field,
  Muted,
  Notice,
  OptionRow,
  scrollContent,
  Sheet,
  SheetError,
  SheetText,
  SheetTitle,
  Spinner,
} from "./ui";

type Section = RouterOutputs["kitchen"]["menu"][number];
type Dish = Section["items"][number];
type GroupInput = RouterInputs["kitchen"]["saveOptions"]["groups"][number];
type OptionInput = GroupInput["options"][number];

export function refreshKitchen() {
  return queryClient.invalidateQueries({ queryKey: trpc.kitchen.pathKey() });
}

/** Waits for the new menu too, so the next step never shows the old one. */
const saves = { onSuccess: refreshKitchen };

const cents = (text: string) => Math.round(Number(text.trim() || "0") * 100);

/** The content of a sheet: a title, one thing to do, and a way back. */
function Step({
  title,
  error,
  back,
  onBack,
  children,
}: {
  title: string;
  error?: unknown;
  back: string;
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 12, padding: 20 }}
    >
      <SheetTitle>{title}</SheetTitle>
      {children}
      {error ? <SheetError>{errorText(error)}</SheetError> : null}
      <Button label={back} variant="quiet" className="h-12" onPress={onBack} />
    </ScrollView>
  );
}

/** Two rows that move something one place, and where it stands now. */
function MoveRows({
  name,
  index,
  count,
  busy,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  busy: boolean;
  onMove: (direction: "up" | "down") => Promise<unknown>;
}) {
  if (count < 2) return null;
  const move = async (direction: "up" | "down") => {
    await onMove(direction);
    const place = index + (direction === "up" ? 0 : 2);
    AccessibilityInfo.announceForAccessibility(
      `${name} is now number ${place} of ${count}.`,
    );
  };
  return (
    <View style={{ gap: 8 }}>
      <SheetText>{`Place on the menu: ${index + 1} of ${count}`}</SheetText>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {(["up", "down"] as const).map((direction) => (
          <View key={direction} style={{ flex: 1 }}>
            <Button
              label={direction === "up" ? "Move up" : "Move down"}
              accessibilityLabel={`Move ${name} ${direction}`}
              variant="ghost"
              disabled={
                busy || (direction === "up" ? index === 0 : index === count - 1)
              }
              // A failed move is shown by the sheet.
              onPress={() => void move(direction).catch(() => undefined)}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- One dish

/** Name, price and description, for a new dish or one on the menu. */
function DetailsStep({
  restaurantId,
  categoryId,
  dish,
  back,
  onBack,
  onSaved,
}: {
  restaurantId: string;
  categoryId: string;
  dish: Dish | null;
  back: string;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(dish?.name ?? "");
  const [description, setDescription] = useState(dish?.description ?? "");
  const [price, setPrice] = useState(
    dish ? (dish.priceCents / 100).toFixed(2) : "",
  );
  const save = useMutation(trpc.kitchen.saveItem.mutationOptions(saves));
  const priceCents = cents(price);
  const ok = name.trim().length > 0 && price.trim() !== "" && priceCents >= 0;
  return (
    <Step
      title={dish ? `Edit ${dish.name}` : "Add a dish"}
      error={save.error}
      back={back}
      onBack={onBack}
    >
      <Field label="Name" value={name} onChangeText={setName} />
      <Field
        label="Description"
        value={description}
        onChangeText={setDescription}
        maxLength={240}
      />
      <Field
        label="Price in dollars"
        value={price}
        onChangeText={setPrice}
        keyboardType="decimal-pad"
        placeholder="0.00"
      />
      <Button
        label="Save dish"
        busy={save.isPending}
        disabled={!ok}
        onPress={() =>
          save.mutate(
            {
              id: dish?.id,
              restaurantId,
              categoryId,
              name: name.trim(),
              description: description.trim() || undefined,
              priceCents,
            },
            { onSuccess: onSaved },
          )
        }
      />
    </Step>
  );
}

function groupRule(g: { minChoices: number; maxChoices: number }) {
  if (g.minChoices === 0) return `Optional, up to ${g.maxChoices}`;
  return g.minChoices === g.maxChoices
    ? `Must choose ${g.minChoices}`
    : `Must choose ${g.minChoices} to ${g.maxChoices}`;
}

/** What a group is called, and how many of its choices a customer takes. */
function GroupStep({
  group,
  busy,
  error,
  onBack,
  onSave,
}: {
  group: GroupInput | null;
  busy: boolean;
  error: unknown;
  onBack: () => void;
  onSave: (next: Omit<GroupInput, "options">) => void;
}) {
  const [name, setName] = useState(group?.name ?? "");
  const [required, setRequired] = useState((group?.minChoices ?? 1) > 0);
  const [max, setMax] = useState(group?.maxChoices ?? 1);
  return (
    <Step
      title={group ? `Edit ${group.name}` : "Add a group of choices"}
      error={error}
      back="Back"
      onBack={onBack}
    >
      <Field
        label="Group name, such as Size or Toppings"
        value={name}
        onChangeText={setName}
        maxLength={40}
      />
      <SheetText>Does the customer have to choose?</SheetText>
      <Choices
        options={[
          ["yes", "Yes, required"],
          ["no", "No, optional"],
        ]}
        value={required ? "yes" : "no"}
        onChange={(v) => setRequired(v === "yes")}
      />
      <SheetText>How many can they choose at most?</SheetText>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Button
          label="−"
          accessibilityLabel="One fewer"
          variant="ghost"
          disabled={max <= 1}
          onPress={() => setMax(max - 1)}
        />
        <Text
          accessibilityLabel={`Up to ${max}`}
          accessibilityLiveRegion="polite"
          style={{
            minWidth: 32,
            textAlign: "center",
            fontSize: 20,
            fontWeight: "700",
            color: colors.ink,
          }}
        >
          {max}
        </Text>
        <Button
          label="+"
          accessibilityLabel="One more"
          variant="ghost"
          disabled={max >= 10}
          onPress={() => setMax(max + 1)}
        />
      </View>
      <Button
        label={group ? "Save group" : "Next: add the first choice"}
        busy={busy}
        disabled={!name.trim()}
        onPress={() =>
          onSave({
            name: name.trim(),
            // Keeps a rule such as "at least 2" when it still fits.
            minChoices: required
              ? Math.min(max, Math.max(1, group?.minChoices ?? 1))
              : 0,
            maxChoices: max,
          })
        }
      />
    </Step>
  );
}

/** One choice: what it is called and what it adds to the price. */
function OptionStep({
  groupName,
  option,
  only,
  busy,
  error,
  onBack,
  onSave,
  onDelete,
}: {
  groupName: string;
  option: OptionInput | null;
  /** The last one in its group, which can't be deleted by itself. */
  only: boolean;
  busy: boolean;
  error: unknown;
  onBack: () => void;
  onSave: (next: OptionInput) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(option?.name ?? "");
  const [extra, setExtra] = useState(
    option?.extraCents ? (option.extraCents / 100).toFixed(2) : "",
  );
  const extraCents = cents(extra);
  return (
    <Step
      title={option ? `Edit ${option.name}` : `Add a choice to ${groupName}`}
      error={error}
      back="Back"
      onBack={onBack}
    >
      <Field
        label="Name, such as Large or Avocado"
        value={name}
        onChangeText={setName}
        maxLength={40}
      />
      <Field
        label="Extra price in dollars, empty if free"
        value={extra}
        onChangeText={setExtra}
        keyboardType="numbers-and-punctuation"
        placeholder="0.00"
      />
      <Button
        label="Save choice"
        busy={busy}
        disabled={!name.trim() || Number.isNaN(extraCents)}
        onPress={() =>
          onSave({
            name: name.trim(),
            extraCents,
            isAvailable: option?.isAvailable ?? true,
          })
        }
      />
      {!option ? null : only ? (
        <SheetText>
          This is the only choice in the group. To remove it, delete the group.
        </SheetText>
      ) : (
        <Button
          label={`Delete ${option.name}`}
          variant="ghost"
          disabled={busy}
          onPress={onDelete}
        />
      )}
    </Step>
  );
}

type DishStep =
  | { at: "dish" | "details" | "section" | "delete" | "choices" }
  | { at: "group" | "deleteGroup"; group: number }
  /** No group yet means a new one. */
  | { at: "groupForm"; group: number | null }
  | { at: "optionForm"; group: number; option: number | null }
  | { at: "firstOption"; draft: Omit<GroupInput, "options"> };

/** Everything about one dish, one step at a time in the same sheet. */
function DishSheet({
  restaurantId,
  section,
  sections,
  dish,
  onClose,
}: {
  restaurantId: string;
  section: Section;
  sections: Section[];
  dish: Dish;
  onClose: () => void;
}) {
  const [step, setStep] = useState<DishStep>({ at: "dish" });
  const move = useMutation(trpc.kitchen.moveItem.mutationOptions(saves));
  const change = useMutation(trpc.kitchen.saveItem.mutationOptions(saves));
  const remove = useMutation(
    trpc.kitchen.deleteItem.mutationOptions({
      onSuccess: () => {
        onClose();
        void refreshKitchen();
      },
    }),
  );
  const saveOptions = useMutation(
    trpc.kitchen.saveOptions.mutationOptions(saves),
  );
  const setOption = useMutation(
    trpc.kitchen.setOptionAvailable.mutationOptions({
      onSettled: refreshKitchen,
    }),
  );
  const go = (next: DishStep) => {
    // An old error has nothing to do with the next step.
    for (const m of [move, change, remove, saveOptions, setOption]) m.reset();
    setStep(next);
  };
  const groups: GroupInput[] = dish.optionGroups;
  const save = (next: GroupInput[], then: DishStep) =>
    saveOptions.mutate(
      { restaurantId, itemId: dish.id, groups: next },
      { onSuccess: () => go(then) },
    );
  const saving = { busy: saveOptions.isPending, error: saveOptions.error };

  const content = () => {
    if (step.at === "details") {
      return (
        <DetailsStep
          restaurantId={restaurantId}
          categoryId={section.id}
          dish={dish}
          back="Back"
          onBack={() => go({ at: "dish" })}
          onSaved={() => go({ at: "dish" })}
        />
      );
    }
    if (step.at === "section") {
      return (
        <Step
          title={`Move ${dish.name} to`}
          error={change.error}
          back="Back"
          onBack={() => go({ at: "dish" })}
        >
          {sections.map((s) => (
            <OptionRow
              key={s.id}
              label={s.name}
              selected={s.id === section.id}
              onPress={() => {
                if (change.isPending || s.id === section.id) return;
                change.mutate(
                  {
                    id: dish.id,
                    restaurantId,
                    categoryId: s.id,
                    name: dish.name,
                    description: dish.description ?? undefined,
                    priceCents: dish.priceCents,
                  },
                  { onSuccess: () => go({ at: "dish" }) },
                );
              }}
            />
          ))}
        </Step>
      );
    }
    if (step.at === "delete") {
      return (
        <Step
          title={`Delete ${dish.name}?`}
          error={remove.error}
          back={`Keep ${dish.name}`}
          onBack={() => go({ at: "dish" })}
        >
          <SheetText>
            It is gone from your menu for good, with its choices. Past orders
            still show it. Only out for a while? Choose Hidden instead.
          </SheetText>
          <Button
            label={`Delete ${dish.name}`}
            busy={remove.isPending}
            onPress={() => remove.mutate({ restaurantId, itemId: dish.id })}
          />
        </Step>
      );
    }
    if (step.at === "choices") {
      return (
        <Step
          title={`Choices for ${dish.name}`}
          back="Back"
          onBack={() => go({ at: "dish" })}
        >
          <SheetText>
            {groups.length === 0
              ? "This dish has no choices. Add a group such as Size or Toppings."
              : "Tap a group to change it, or to mark a choice sold out."}
          </SheetText>
          {groups.map((g, i) => {
            const out = g.options.filter((o) => o.isAvailable === false);
            return (
              <OptionRow
                key={i}
                label={g.name}
                hint={[
                  groupRule(g),
                  g.options.map((o) => o.name).join(", "),
                  out.length > 0
                    ? `Sold out: ${out.map((o) => o.name).join(", ")}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(". ")}
                onPress={() => go({ at: "group", group: i })}
              />
            );
          })}
          {groups.length < 8 ? (
            <Button
              label="Add a group"
              variant="ghost"
              onPress={() => go({ at: "groupForm", group: null })}
            />
          ) : null}
        </Step>
      );
    }
    if (step.at === "firstOption") {
      return (
        <OptionStep
          {...saving}
          groupName={step.draft.name}
          option={null}
          only
          onBack={() => go({ at: "choices" })}
          onSave={(o) =>
            save([...groups, { ...step.draft, options: [o] }], {
              at: "group",
              group: groups.length,
            })
          }
          onDelete={() => undefined}
        />
      );
    }
    if (step.at === "groupForm" && step.group === null) {
      return (
        <GroupStep
          {...saving}
          group={null}
          onBack={() => go({ at: "choices" })}
          onSave={(draft) => go({ at: "firstOption", draft })}
        />
      );
    }

    const at = "group" in step ? step.group : null;
    const group = at === null ? undefined : dish.optionGroups[at];
    if (at === null || !group) {
      return (
        <Step title={dish.name} back="Done" onBack={onClose}>
          {dish.outOfChoices ? (
            <SheetText>
              {`Customers see this dish as sold out, because too few choices are left under ${dish.outOfChoices}.`}
            </SheetText>
          ) : null}
          <OptionRow
            label="Name, price and description"
            hint={formatCents(dish.priceCents)}
            onPress={() => go({ at: "details" })}
          />
          <OptionRow
            label="Choices"
            hint={dish.optionSummary || "None yet, such as sizes or toppings"}
            onPress={() => go({ at: "choices" })}
          />
          {sections.length > 1 ? (
            <OptionRow
              label="Section"
              hint={section.name}
              onPress={() => go({ at: "section" })}
            />
          ) : null}
          <MoveRows
            name={dish.name}
            index={section.items.findIndex((i) => i.id === dish.id)}
            count={section.items.length}
            busy={move.isPending}
            onMove={(direction) =>
              move.mutateAsync({ restaurantId, itemId: dish.id, direction })
            }
          />
          {move.error ? <SheetError>{errorText(move.error)}</SheetError> : null}
          <Button
            label="Delete dish"
            variant="ghost"
            onPress={() => go({ at: "delete" })}
          />
        </Step>
      );
    }

    const replaceGroup = (next: GroupInput) =>
      groups.map((g, i) => (i === at ? next : g));
    const here: DishStep = { at: "group", group: at };
    if (step.at === "groupForm") {
      return (
        <GroupStep
          {...saving}
          group={group}
          onBack={() => go(here)}
          onSave={(next) =>
            save(replaceGroup({ ...next, options: group.options }), here)
          }
        />
      );
    }
    if (step.at === "optionForm") {
      const index = step.option;
      return (
        <OptionStep
          {...saving}
          groupName={group.name}
          option={index === null ? null : (group.options[index] ?? null)}
          only={group.options.length === 1}
          onBack={() => go(here)}
          onSave={(o) =>
            save(
              replaceGroup({
                ...group,
                options:
                  index === null
                    ? [...group.options, o]
                    : group.options.map((x, i) => (i === index ? o : x)),
              }),
              here,
            )
          }
          onDelete={() =>
            save(
              replaceGroup({
                ...group,
                options: group.options.filter((_, i) => i !== index),
              }),
              here,
            )
          }
        />
      );
    }
    if (step.at === "deleteGroup") {
      return (
        <Step
          title={`Delete ${group.name}?`}
          error={saveOptions.error}
          back={`Keep ${group.name}`}
          onBack={() => go(here)}
        >
          <SheetText>
            {`Its ${group.options.length === 1 ? "choice goes" : `${group.options.length} choices go`} with it. Past orders still show what people chose.`}
          </SheetText>
          <Button
            label={`Delete ${group.name}`}
            busy={saveOptions.isPending}
            onPress={() =>
              save(
                groups.filter((_, i) => i !== at),
                { at: "choices" },
              )
            }
          />
        </Step>
      );
    }
    return (
      <Step
        title={group.name}
        error={setOption.error}
        back="Back"
        onBack={() => go({ at: "choices" })}
      >
        <SheetText>
          {`${groupRule(group)}. Switch a choice off when you run out. It shows as sold out until you switch it back on.`}
        </SheetText>
        {group.options.map((o, i) => (
          <View
            key={o.id}
            style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
          >
            <View style={{ flex: 1 }}>
              <OptionRow
                label={o.name}
                hint={[
                  o.extraCents === 0
                    ? "No extra cost"
                    : `${o.extraCents > 0 ? "+" : "−"}${formatCents(Math.abs(o.extraCents))}`,
                  o.isAvailable ? null : "Sold out",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                onPress={() => go({ at: "optionForm", group: at, option: i })}
              />
            </View>
            <Switch
              accessibilityLabel={`${o.name} available`}
              value={o.isAvailable}
              disabled={setOption.isPending}
              onValueChange={(isAvailable) =>
                setOption.mutate({
                  restaurantId,
                  optionId: o.id,
                  isAvailable,
                })
              }
              trackColor={{ true: colors.green, false: colors.line }}
            />
          </View>
        ))}
        {group.options.length < 20 ? (
          <Button
            label="Add a choice"
            variant="ghost"
            onPress={() => go({ at: "optionForm", group: at, option: null })}
          />
        ) : null}
        <Button
          label="Group name and rules"
          variant="ghost"
          onPress={() => go({ at: "groupForm", group: at })}
        />
        <Button
          label="Delete group"
          variant="ghost"
          onPress={() => go({ at: "deleteGroup", group: at })}
        />
      </Step>
    );
  };

  return <Sheet onClose={onClose}>{content()}</Sheet>;
}

// ------------------------------------------------------------- One section

/** Names a new section, or renames one. */
function SectionNameStep({
  restaurantId,
  section,
  back,
  onBack,
  onSaved,
}: {
  restaurantId: string;
  section: Section | null;
  back: string;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(section?.name ?? "");
  const add = useMutation(trpc.kitchen.addCategory.mutationOptions(saves));
  const rename = useMutation(
    trpc.kitchen.renameCategory.mutationOptions(saves),
  );
  return (
    <Step
      title={section ? `Rename ${section.name}` : "Add a section"}
      error={add.error ?? rename.error}
      back={back}
      onBack={onBack}
    >
      <Field
        label="Section name, such as Mains or Drinks"
        value={name}
        onChangeText={setName}
        maxLength={40}
      />
      <Button
        label="Save section"
        busy={add.isPending || rename.isPending}
        disabled={!name.trim()}
        onPress={() => {
          const done = { onSuccess: onSaved };
          if (section) {
            rename.mutate(
              { restaurantId, categoryId: section.id, name: name.trim() },
              done,
            );
          } else {
            add.mutate({ restaurantId, name: name.trim() }, done);
          }
        }}
      />
    </Step>
  );
}

function SectionSheet({
  restaurantId,
  section,
  sections,
  onClose,
}: {
  restaurantId: string;
  section: Section;
  sections: Section[];
  onClose: () => void;
}) {
  const [step, setStep] = useState<"section" | "name" | "delete">("section");
  const others = sections.filter((s) => s.id !== section.id);
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? "");
  const move = useMutation(trpc.kitchen.moveCategory.mutationOptions(saves));
  const remove = useMutation(
    trpc.kitchen.deleteCategory.mutationOptions({
      onSuccess: () => {
        onClose();
        void refreshKitchen();
      },
    }),
  );
  const count = section.items.length;
  const back = () => setStep("section");
  const dishes = count === 1 ? "1 dish" : `${count} dishes`;
  const stuck = count > 0 && others.length === 0;

  return (
    <Sheet onClose={onClose}>
      {step === "name" ? (
        <SectionNameStep
          restaurantId={restaurantId}
          section={section}
          back="Back"
          onBack={back}
          onSaved={back}
        />
      ) : step === "delete" ? (
        <Step
          title={`Delete ${section.name}?`}
          error={remove.error}
          back={`Keep ${section.name}`}
          onBack={back}
        >
          <SheetText>
            {stuck
              ? `This is your only section, so its ${dishes} would have nowhere to go. Add another section first, or delete the dishes.`
              : count > 0
                ? `No dish is deleted. Where should its ${dishes} go?`
                : "The section is empty, so no dish is affected."}
          </SheetText>
          {count > 0
            ? others.map((s) => (
                <OptionRow
                  key={s.id}
                  label={s.name}
                  selected={moveTo === s.id}
                  onPress={() => setMoveTo(s.id)}
                />
              ))
            : null}
          {stuck ? null : (
            <Button
              label={
                count > 0 ? "Move dishes and delete" : `Delete ${section.name}`
              }
              busy={remove.isPending}
              onPress={() =>
                remove.mutate({
                  restaurantId,
                  categoryId: section.id,
                  moveItemsTo: count > 0 ? moveTo : undefined,
                })
              }
            />
          )}
        </Step>
      ) : (
        <Step
          title={section.name}
          error={move.error}
          back="Done"
          onBack={onClose}
        >
          <OptionRow label="Rename" onPress={() => setStep("name")} />
          <MoveRows
            name={section.name}
            index={sections.findIndex((s) => s.id === section.id)}
            count={sections.length}
            busy={move.isPending}
            onMove={(direction) =>
              move.mutateAsync({
                restaurantId,
                categoryId: section.id,
                direction,
              })
            }
          />
          <Button
            label="Delete section"
            variant="ghost"
            onPress={() => setStep("delete")}
          />
        </Step>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- The menu

const STATES = DISH_STATES.map(
  (state) => [state, DISH_STATE_LABEL[state]] as const,
);

type Open =
  | { what: "dish" | "section"; id: string }
  | { what: "newDish"; sectionId: string }
  | { what: "newSection" };

export function Menu({ restaurantId }: { restaurantId: string }) {
  const menu = useQuery(trpc.kitchen.menu.queryOptions({ restaurantId }));
  const setState = useMutation(
    trpc.kitchen.setItemState.mutationOptions({
      onSettled: refreshKitchen,
      onError: (e) => Alert.alert("That didn’t work", errorText(e)),
    }),
  );
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  if (menu.isLoading) return <Spinner />;
  const sections = menu.data;
  if (!sections) {
    return (
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Body className="text-center">We couldn’t load your menu.</Body>
        <Button label="Try again" onPress={() => void menu.refetch()} />
      </View>
    );
  }
  // Looked up each time, so an open sheet follows what was just saved.
  const inSection =
    open?.what === "dish"
      ? sections.find((s) => s.items.some((i) => i.id === open.id))
      : open?.what === "section"
        ? sections.find((s) => s.id === open.id)
        : undefined;
  const dish =
    open?.what === "dish"
      ? inSection?.items.find((i) => i.id === open.id)
      : undefined;
  /** What was just pressed shows at once, before the server answers. */
  const stateOf = (item: Dish): DishState =>
    setState.isPending && setState.variables.itemId === item.id
      ? setState.variables.state
      : item.state;

  return (
    <ScrollView contentContainerStyle={scrollContent}>
      <Muted className="text-base">
        Ran out of something? Press “Sold out today” and it comes back by itself
        tomorrow. “Hidden” takes a dish off the menu until you bring it back.
      </Muted>
      {sections.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Body className="font-semibold">Your menu is empty</Body>
          <Muted className="mt-1 text-center">
            Add a section such as Mains or Drinks, then add dishes to it.
          </Muted>
        </Card>
      ) : null}
      {sections.map((s) => (
        <View key={s.id} className="gap-2">
          <View className="flex-row items-center justify-between gap-3">
            <Text
              accessibilityRole="header"
              className="text-foreground flex-1 text-xl font-bold"
            >
              {s.name}
            </Text>
            <Button
              label="Edit section"
              accessibilityLabel={`Edit the ${s.name} section`}
              variant="quiet"
              className="h-11 px-2"
              onPress={() => setOpen({ what: "section", id: s.id })}
            />
          </View>
          <Card className="gap-0 py-1">
            {s.items.length === 0 ? (
              <Muted className="py-3">
                No dishes yet. Customers don’t see this section until it has
                one.
              </Muted>
            ) : null}
            {s.items.map((item, i) => (
              <View
                key={item.id}
                className={
                  i > 0 ? "border-border gap-3 border-t py-3" : "gap-3 py-3"
                }
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${item.name}, ${formatCents(item.priceCents)}`}
                  onPress={() => setOpen({ what: "dish", id: item.id })}
                  className="flex-row items-center gap-3 active:opacity-70"
                >
                  <View className="flex-1">
                    <Body className="font-semibold">{item.name}</Body>
                    <Muted>
                      {formatCents(item.priceCents)}
                      {item.optionSummary ? " · Has choices" : ""}
                    </Muted>
                  </View>
                  <Text className="text-primary text-base font-semibold">
                    Edit
                  </Text>
                </Pressable>
                {item.outOfChoices ? (
                  <Notice>
                    {`Shows as sold out: too few choices left under ${item.outOfChoices}.`}
                  </Notice>
                ) : null}
                <View accessibilityLabel={`${item.name} is`}>
                  <Choices
                    options={STATES}
                    value={stateOf(item)}
                    onChange={(state) => {
                      if (setState.isPending || state === item.state) return;
                      setState.mutate({ restaurantId, itemId: item.id, state });
                    }}
                  />
                </View>
              </View>
            ))}
            <Button
              label={`Add a dish to ${s.name}`}
              variant="quiet"
              className="h-11"
              onPress={() => setOpen({ what: "newDish", sectionId: s.id })}
            />
          </Card>
        </View>
      ))}
      <Button
        label="Add a section"
        variant="ghost"
        onPress={() => setOpen({ what: "newSection" })}
      />

      {dish && inSection ? (
        <DishSheet
          key={dish.id}
          restaurantId={restaurantId}
          section={inSection}
          sections={sections}
          dish={dish}
          onClose={close}
        />
      ) : null}
      {open?.what === "section" && inSection ? (
        <SectionSheet
          key={inSection.id}
          restaurantId={restaurantId}
          section={inSection}
          sections={sections}
          onClose={close}
        />
      ) : null}
      {open?.what === "newDish" ? (
        <Sheet onClose={close}>
          <DetailsStep
            restaurantId={restaurantId}
            categoryId={open.sectionId}
            dish={null}
            back="Cancel"
            onBack={close}
            onSaved={close}
          />
        </Sheet>
      ) : null}
      {open?.what === "newSection" ? (
        <Sheet onClose={close}>
          <SectionNameStep
            restaurantId={restaurantId}
            section={null}
            back="Cancel"
            onBack={close}
            onSaved={close}
          />
        </Sheet>
      ) : null}
    </ScrollView>
  );
}
