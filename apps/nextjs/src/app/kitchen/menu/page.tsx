"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import type { DishState } from "@opendash/validators";
import { cn } from "@opendash/ui";
import {
  DISH_STATE_LABEL,
  DISH_STATES,
  errorText,
  formatCents,
} from "@opendash/validators";

import { Gate, Page } from "~/components/header";
import { Waiting } from "~/components/load";
import {
  Button,
  Chip,
  Confirm,
  Empty,
  Field,
  Input,
  inputClass,
  Modal,
  Notice,
  Switch,
} from "~/components/ui";
import { useMyRestaurant } from "~/components/use-restaurant";
import { useTRPC } from "~/trpc/react";

type Category = RouterOutputs["kitchen"]["menu"][number];
type Item = Category["items"][number];

function ItemForm({
  restaurantId,
  category,
  categories,
  item,
  onDelete,
  onDone,
}: {
  restaurantId: string;
  category: Category;
  categories: Category[];
  item: Item | null;
  onDelete: () => void;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [name, setName] = useState(item?.name ?? "");
  const [categoryId, setCategoryId] = useState(category.id);
  const [description, setDescription] = useState(item?.description ?? "");
  const [price, setPrice] = useState(
    item ? (item.priceCents / 100).toFixed(2) : "",
  );
  const save = useMutation(
    trpc.kitchen.saveItem.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: trpc.kitchen.menu.queryKey(),
        });
        onDone();
      },
    }),
  );
  return (
    <Modal
      title={item ? `Edit ${item.name}` : `Add to ${category.name}`}
      onClose={onDone}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            id: item?.id,
            restaurantId,
            categoryId,
            name,
            description: description || undefined,
            priceCents: Math.round(Number(price) * 100),
          });
        }}
      >
        <Field label="Name">
          <Input
            required
            data-autofocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field
          label="Description"
          optional
          hint="One line customers see under the name."
        >
          <Input
            maxLength={240}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <Field label="Price in dollars">
          <Input
            required
            inputMode="decimal"
            pattern="[0-9]+(\.[0-9]{1,2})?"
            title="A price such as 12.50"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="12.50"
          />
        </Field>
        {item && categories.length > 1 ? (
          <Field label="Section">
            <select
              className={inputClass}
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {save.error ? (
          <Notice tone="red">{errorText(save.error)}</Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          {item ? (
            <Button variant="danger" className="mr-auto" onClick={onDelete}>
              Delete dish
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {item ? "Save changes" : "Add dish"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface GroupDraft {
  name: string;
  required: boolean;
  maxChoices: string;
  options: { name: string; extra: string; isAvailable: boolean }[];
}

/** The choices a customer makes on a dish, such as a size or toppings. */
function OptionsForm({
  restaurantId,
  item,
  onDone,
}: {
  restaurantId: string;
  item: Item;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [groups, setGroups] = useState<GroupDraft[]>(
    item.optionGroups.map((g) => ({
      name: g.name,
      required: g.minChoices > 0,
      maxChoices: String(g.maxChoices),
      options: g.options.map((o) => ({
        name: o.name,
        extra: o.extraCents ? (o.extraCents / 100).toFixed(2) : "",
        isAvailable: o.isAvailable,
      })),
    })),
  );
  const change = (i: number, patch: Partial<GroupDraft>) =>
    setGroups((all) => all.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const save = useMutation(
    trpc.kitchen.saveOptions.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: trpc.kitchen.menu.queryKey(),
        });
        onDone();
      },
    }),
  );

  return (
    <Modal title={`Choices for ${item.name}`} onClose={onDone}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            restaurantId,
            itemId: item.id,
            groups: groups.map((g) => {
              const options = g.options.filter((o) => o.name.trim());
              const max = Math.min(
                Math.max(1, Math.round(Number(g.maxChoices)) || 1),
                Math.max(1, options.length),
              );
              return {
                name: g.name,
                minChoices: g.required ? 1 : 0,
                maxChoices: max,
                options: options.map((o) => ({
                  name: o.name,
                  extraCents: Math.round(Number(o.extra) * 100) || 0,
                  isAvailable: o.isAvailable,
                })),
              };
            }),
          });
        }}
      >
        {groups.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            This dish has no choices. Add a group such as Size or Toppings.
          </p>
        ) : null}
        {groups.map((g, i) => (
          <fieldset key={i} className="rounded-xl border p-4">
            <legend className="sr-only">Group {i + 1}</legend>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <Field label="Group name">
                <Input
                  required
                  maxLength={40}
                  placeholder="Size"
                  value={g.name}
                  onChange={(e) => change(i, { name: e.target.value })}
                />
              </Field>
              <Field label="Can choose up to">
                <Input
                  type="number"
                  min={1}
                  max={10}
                  className="w-24"
                  value={g.maxChoices}
                  onChange={(e) => change(i, { maxChoices: e.target.value })}
                />
              </Field>
            </div>
            <label className="mt-1 flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="accent-primary size-5"
                checked={g.required}
                onChange={(e) => change(i, { required: e.target.checked })}
              />
              The customer has to choose
            </label>
            <ul className="mt-3 flex flex-col gap-2">
              {g.options.map((o, j) => {
                const setOption = (patch: Partial<typeof o>) =>
                  change(i, {
                    options: g.options.map((x, k) =>
                      k === j ? { ...x, ...patch } : x,
                    ),
                  });
                return (
                  <li
                    key={j}
                    className="flex items-center gap-2 max-sm:flex-wrap"
                  >
                    <Input
                      required
                      className="max-sm:w-full"
                      maxLength={40}
                      aria-label={`Choice ${j + 1} name`}
                      placeholder="Large"
                      value={o.name}
                      onChange={(e) => setOption({ name: e.target.value })}
                    />
                    <Input
                      inputMode="decimal"
                      aria-label={`Choice ${j + 1} extra price in dollars`}
                      placeholder="Extra $"
                      pattern="[+\-]?[0-9]*(\.[0-9]{1,2})?"
                      title="An extra price such as 1.50, or nothing"
                      className="w-28 shrink-0"
                      value={o.extra}
                      onChange={(e) => setOption({ extra: e.target.value })}
                    />
                    <Button
                      variant="quiet"
                      size="sm"
                      aria-label={`Remove choice ${j + 1}`}
                      disabled={g.options.length === 1}
                      onClick={() =>
                        change(i, {
                          options: g.options.filter((_, k) => k !== j),
                        })
                      }
                    >
                      Remove
                    </Button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex justify-between">
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  change(i, {
                    options: [
                      ...g.options,
                      { name: "", extra: "", isAvailable: true },
                    ],
                  })
                }
              >
                Add a choice
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() =>
                  setGroups((all) => all.filter((_, j) => j !== i))
                }
              >
                Remove group
              </Button>
            </div>
          </fieldset>
        ))}
        <div>
          <Button
            variant="ghost"
            onClick={() =>
              setGroups((all) => [
                ...all,
                {
                  name: "",
                  required: false,
                  maxChoices: "1",
                  options: [{ name: "", extra: "", isAvailable: true }],
                },
              ])
            }
          >
            Add a group
          </Button>
        </div>
        {save.error ? (
          <Notice tone="red">{errorText(save.error)}</Notice>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save choices
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** The choices of a dish: a switch for each one, and the way to edit them. */
function Choices({
  restaurantId,
  item,
  onDone,
}: {
  restaurantId: string;
  item: Item;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(item.optionGroups.length === 0);
  const set = useMutation(
    trpc.kitchen.setOptionAvailable.mutationOptions({
      onSettled: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.kitchen.menu.queryKey(),
        }),
    }),
  );
  if (editing) {
    return (
      <OptionsForm restaurantId={restaurantId} item={item} onDone={onDone} />
    );
  }
  return (
    <Modal title={`Choices for ${item.name}`} onClose={onDone}>
      <p className="text-muted-foreground text-sm">
        Switch a choice off when you run out. Customers see it as sold out until
        you switch it back on.
      </p>
      {item.optionGroups.map((g) => (
        <section key={g.id} className="mt-5">
          <h3 className="font-semibold">{g.name}</h3>
          <ul className="mt-1 flex flex-col divide-y">
            {g.options.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="flex-1">{o.name}</span>
                <span
                  className={cn(
                    !o.isAvailable && "text-warn-foreground font-semibold",
                  )}
                >
                  {o.isAvailable ? "Available" : "Sold out"}
                </span>
                <Switch
                  label={`${g.name}: ${o.name} available`}
                  checked={o.isAvailable}
                  disabled={set.isPending}
                  onChange={(isAvailable) =>
                    set.mutate({ restaurantId, optionId: o.id, isAvailable })
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {item.outOfChoices ? (
        <div className="mt-4">
          <Notice tone="amber">
            Too few choices are left under {item.outOfChoices}, so customers see{" "}
            {item.name} as sold out.
          </Notice>
        </div>
      ) : null}
      {set.error ? (
        <div className="mt-4">
          <Notice tone="red">{errorText(set.error)}</Notice>
        </div>
      ) : null}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setEditing(true)}>
          Edit choices and prices
        </Button>
        <Button onClick={onDone}>Done</Button>
      </div>
    </Modal>
  );
}

/** Renames a section, or deletes it once its dishes have somewhere to go. */
function SectionForm({
  restaurantId,
  section,
  others,
  onDone,
}: {
  restaurantId: string;
  section: Category;
  others: Category[];
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const options = {
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: trpc.kitchen.menu.queryKey(),
      });
      onDone();
    },
  };
  const rename = useMutation(
    trpc.kitchen.renameCategory.mutationOptions(options),
  );
  const remove = useMutation(
    trpc.kitchen.deleteCategory.mutationOptions(options),
  );
  const [name, setName] = useState(section.name);
  const [deleting, setDeleting] = useState(false);
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? "");
  const count = section.items.length;
  const dishes = count === 1 ? "1 dish" : `${count} dishes`;

  if (deleting && count > 0 && others.length === 0) {
    return (
      <Modal title={`${section.name} still has dishes`} onClose={onDone}>
        <p className="text-sm">
          This is your only section, so its {dishes} would have nowhere to go.
          Add another section first, or delete the dishes.
        </p>
        <div className="mt-6 flex justify-end">
          <Button onClick={onDone}>OK</Button>
        </div>
      </Modal>
    );
  }
  if (deleting) {
    return (
      <Confirm
        title={`Delete ${section.name}?`}
        confirm={
          count > 0 ? "Move dishes and delete" : `Delete ${section.name}`
        }
        keep={`Keep ${section.name}`}
        pending={remove.isPending}
        error={remove.error}
        onConfirm={() =>
          remove.mutate({
            restaurantId,
            categoryId: section.id,
            moveItemsTo: count > 0 ? moveTo : undefined,
          })
        }
        onClose={() => setDeleting(false)}
      >
        {count > 0 ? (
          <Field
            label={`Move its ${dishes} to`}
            hint="No dish is deleted. They go to the end of that section."
          >
            <select
              className={inputClass}
              value={moveTo}
              onChange={(e) => setMoveTo(e.target.value)}
            >
              {others.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p>The section is empty, so no dish is affected.</p>
        )}
      </Confirm>
    );
  }
  return (
    <Modal title={`Edit ${section.name}`} onClose={onDone}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          rename.mutate({ restaurantId, categoryId: section.id, name });
        }}
      >
        <Field label="Section name">
          <Input
            required
            data-autofocus
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {rename.error ? (
          <Notice tone="red">{errorText(rename.error)}</Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="danger"
            className="mr-auto"
            onClick={() => setDeleting(true)}
          >
            Delete section
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={rename.isPending}>
            Save name
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Up and down buttons for one thing in a list. */
function MoveButtons({
  id,
  name,
  first,
  last,
  onMove,
}: {
  id: string;
  name: string;
  first: boolean;
  last: boolean;
  onMove: (direction: "up" | "down", buttonId: string) => void;
}) {
  return (["up", "down"] as const).map((direction) => {
    const end = direction === "up" ? first : last;
    const buttonId = `${direction}-${id}`;
    return (
      <button
        key={direction}
        id={buttonId}
        type="button"
        aria-label={`Move ${name} ${direction}`}
        // Not "disabled", so the keyboard stays here at the end of the list.
        aria-disabled={end}
        onClick={() => (end ? undefined : onMove(direction, buttonId))}
        className={cn(
          "border-input-border size-11 shrink-0 rounded-lg border text-sm sm:size-9 pointer-coarse:size-11",
          end ? "cursor-not-allowed opacity-40" : "hover:bg-muted",
        )}
      >
        <span aria-hidden>{direction === "up" ? "↑" : "↓"}</span>
      </button>
    );
  });
}

/** Available, sold out today or hidden: one press each. */
function StateButtons({
  item,
  disabled,
  onPick,
}: {
  item: Item;
  disabled: boolean;
  onPick: (state: DishState) => void;
}) {
  return (
    <div
      role="group"
      aria-label={`${item.name} is`}
      className="border-input-border flex overflow-hidden rounded-lg border max-sm:w-full"
    >
      {DISH_STATES.map((state) => {
        const on = item.state === state;
        return (
          <button
            key={state}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => (on ? undefined : onPick(state))}
            className={cn(
              "border-input-border h-11 border-r px-3 text-sm font-semibold whitespace-nowrap last:border-r-0 focus-visible:-outline-offset-2 max-sm:flex-1 max-sm:px-1.5 sm:h-9 pointer-coarse:h-11",
              !on
                ? "text-muted-foreground hover:bg-muted"
                : state === "available"
                  ? "bg-accent text-accent-foreground"
                  : state === "hidden"
                    ? "bg-foreground text-background"
                    : "bg-warn text-warn-foreground",
            )}
          >
            {on ? "✓ " : ""}
            {DISH_STATE_LABEL[state]}
          </button>
        );
      })}
    </div>
  );
}

function Menu({ restaurantId }: { restaurantId: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const menu = useQuery(trpc.kitchen.menu.queryOptions({ restaurantId }));
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: trpc.kitchen.menu.queryKey() });
  const options = { onSettled: refresh };
  const setState = useMutation(
    trpc.kitchen.setItemState.mutationOptions(options),
  );
  const moveSection = useMutation(
    trpc.kitchen.moveCategory.mutationOptions(options),
  );
  const moveItem = useMutation(trpc.kitchen.moveItem.mutationOptions(options));
  const addCategory = useMutation(
    trpc.kitchen.addCategory.mutationOptions({ onSuccess: refresh }),
  );
  const deleteItem = useMutation(
    trpc.kitchen.deleteItem.mutationOptions({
      onSuccess: async () => {
        await refresh();
        setDeleting(null);
      },
    }),
  );
  const [editing, setEditing] = useState<{
    category: Category;
    item: Item | null;
  } | null>(null);
  const [choicesId, setChoicesId] = useState<string | null>(null);
  const [section, setSection] = useState<Category | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [newCategory, setNewCategory] = useState("");
  const sections = menu.data ?? [];
  // Looked up each time, so the dialog follows what was just saved.
  const choices = sections
    .flatMap((c) => c.items)
    .find((i) => i.id === choicesId);
  const moving = moveSection.isPending || moveItem.isPending;

  // Moving a row can take the focus off its button, so it is put back.
  const [said, setSaid] = useState("");
  const focusId = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId.current) return;
    document.getElementById(focusId.current)?.focus();
    focusId.current = null;
  }, [menu.data]);
  const moved = (name: string, direction: string, buttonId: string) => {
    focusId.current = buttonId;
    setSaid(`${name} moved ${direction}.`);
  };

  return (
    <>
      <h1 className="text-3xl font-bold">Menu</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        Ran out of something? Press “Sold out today” and it comes back by itself
        tomorrow. “Hidden” takes a dish off the menu until you bring it back.
      </p>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      {!menu.data ? (
        <div className="mt-6">
          <Waiting query={menu} what="your menu" />
        </div>
      ) : null}
      {menu.data?.length === 0 ? (
        <div className="mt-6">
          <Empty title="Your menu is empty">
            Add a section below, such as Mains or Drinks, then add dishes to it.
          </Empty>
        </div>
      ) : null}

      {sections.map((c, ci) => (
        <section key={c.id} className="mt-8" aria-label={c.name}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-xl font-bold max-sm:w-full">
              {c.name}
            </h2>
            <MoveButtons
              id={c.id}
              name={`the ${c.name} section`}
              first={ci === 0}
              last={ci === sections.length - 1}
              onMove={(direction, buttonId) => {
                if (moving) return;
                moveSection.mutate(
                  { restaurantId, categoryId: c.id, direction },
                  { onSuccess: () => moved(c.name, direction, buttonId) },
                );
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Edit the ${c.name} section`}
              onClick={() => setSection(c)}
            >
              Edit section
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Add a dish to ${c.name}`}
              onClick={() => setEditing({ category: c, item: null })}
            >
              Add dish
            </Button>
          </div>
          {moveSection.error && moveSection.variables.categoryId === c.id ? (
            <div className="mt-3">
              <Notice tone="red">{errorText(moveSection.error)}</Notice>
            </div>
          ) : null}
          <ul className="mt-3 flex flex-col divide-y rounded-xl border">
            {c.items.length === 0 ? (
              <li className="text-muted-foreground px-4 py-4 text-sm">
                No dishes in this section yet. Customers don’t see it until it
                has one.
              </li>
            ) : null}
            {c.items.map((i, ii) => (
              <li key={i.id} className="flex flex-col gap-3 px-4 py-3">
                <div className="flex items-start gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{i.name}</p>
                    <p className="text-muted-foreground line-clamp-2 text-sm">
                      {[
                        i.description,
                        i.optionSummary && `Choices: ${i.optionSummary}`,
                      ]
                        .filter(Boolean)
                        .join(". ")}
                    </p>
                    {i.outOfChoices ? (
                      <Chip tone="amber" className="mt-1 whitespace-normal">
                        Shows as sold out: no choices left under{" "}
                        {i.outOfChoices}
                      </Chip>
                    ) : null}
                  </div>
                  <span className="tabular-nums">
                    {formatCents(i.priceCents)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StateButtons
                    item={i}
                    disabled={setState.isPending}
                    onPick={(state) =>
                      setState.mutate(
                        { restaurantId, itemId: i.id, state },
                        {
                          onSuccess: () =>
                            setSaid(`${i.name}: ${DISH_STATE_LABEL[state]}.`),
                        },
                      )
                    }
                  />
                  <span className="flex-1 max-sm:hidden" />
                  <Button
                    variant="quiet"
                    size="sm"
                    aria-label={`Edit ${i.name}`}
                    onClick={() => setEditing({ category: c, item: i })}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="quiet"
                    size="sm"
                    aria-label={`Choices for ${i.name}`}
                    onClick={() => setChoicesId(i.id)}
                  >
                    Choices
                  </Button>
                  <MoveButtons
                    id={i.id}
                    name={i.name}
                    first={ii === 0}
                    last={ii === c.items.length - 1}
                    onMove={(direction, buttonId) => {
                      if (moving) return;
                      moveItem.mutate(
                        { restaurantId, itemId: i.id, direction },
                        { onSuccess: () => moved(i.name, direction, buttonId) },
                      );
                    }}
                  />
                </div>
                {[setState, moveItem].map((m, n) =>
                  m.error && m.variables.itemId === i.id ? (
                    <Notice key={n} tone="red">
                      {errorText(m.error)}
                    </Notice>
                  ) : null,
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {menu.data ? (
        <form
          className="mt-10 flex max-w-md items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            addCategory.mutate(
              { restaurantId, name: newCategory },
              { onSuccess: () => setNewCategory("") },
            );
          }}
        >
          <Field label="New section" className="flex-1">
            <Input
              required
              maxLength={40}
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              placeholder="Desserts"
            />
          </Field>
          <Button
            type="submit"
            variant="ghost"
            disabled={addCategory.isPending}
          >
            Add section
          </Button>
        </form>
      ) : null}
      {addCategory.error ? (
        <div className="mt-3">
          <Notice tone="red">{errorText(addCategory.error)}</Notice>
        </div>
      ) : null}

      {choices ? (
        <Choices
          restaurantId={restaurantId}
          item={choices}
          onDone={() => setChoicesId(null)}
        />
      ) : null}
      {editing ? (
        <ItemForm
          restaurantId={restaurantId}
          category={editing.category}
          categories={sections}
          item={editing.item}
          onDelete={() => {
            deleteItem.reset();
            setDeleting(editing.item);
            setEditing(null);
          }}
          onDone={() => setEditing(null)}
        />
      ) : null}
      {section ? (
        <SectionForm
          restaurantId={restaurantId}
          section={section}
          others={sections.filter((c) => c.id !== section.id)}
          onDone={() => setSection(null)}
        />
      ) : null}
      {deleting ? (
        <Confirm
          title={`Delete ${deleting.name}?`}
          confirm={`Delete ${deleting.name}`}
          keep={`Keep ${deleting.name}`}
          pending={deleteItem.isPending}
          error={deleteItem.error}
          onConfirm={() =>
            deleteItem.mutate({ restaurantId, itemId: deleting.id })
          }
          onClose={() => setDeleting(null)}
        >
          <p>
            It is gone from your menu for good, with its choices. Past orders
            still show it.
          </p>
          <p>Only out for a while? Choose “Hidden” instead.</p>
        </Confirm>
      ) : null}
    </>
  );
}

function MenuForMine() {
  const restaurant = useMyRestaurant();
  return restaurant ? <Menu restaurantId={restaurant.id} /> : null;
}

export default function KitchenMenuPage() {
  return (
    <Page className="max-w-3xl">
      <Gate need="staff">
        <MenuForMine />
      </Gate>
    </Page>
  );
}
