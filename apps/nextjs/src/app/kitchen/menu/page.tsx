"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { errorText, formatCents } from "@opendash/validators";

import { Gate, Page } from "~/components/header";
import {
  Button,
  Chip,
  Empty,
  Field,
  Input,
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
  item,
  onDone,
}: {
  restaurantId: string;
  category: Category;
  item: Item | null;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [name, setName] = useState(item?.name ?? "");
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
            categoryId: category.id,
            name,
            description: description || undefined,
            priceCents: Math.round(Number(price) * 100),
            isAvailable: item?.isAvailable ?? true,
          });
        }}
      >
        <Field label="Name">
          <Input
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field
          label="Description"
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
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="12.50"
          />
        </Field>
        {save.error ? (
          <Notice tone="red">{errorText(save.error)}</Notice>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {item ? "Save changes" : "Add item"}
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
  options: { name: string; extra: string }[];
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
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-primary size-4"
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
                  <li key={j} className="flex items-center gap-2">
                    <Input
                      required
                      maxLength={40}
                      aria-label={`Choice ${j + 1} name`}
                      placeholder="Large"
                      value={o.name}
                      onChange={(e) => setOption({ name: e.target.value })}
                    />
                    <Input
                      inputMode="decimal"
                      aria-label={`Choice ${j + 1} extra price in dollars`}
                      placeholder="+0.00"
                      className="w-24"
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
                    options: [...g.options, { name: "", extra: "" }],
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
                  options: [{ name: "", extra: "" }],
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

function Menu({ restaurantId }: { restaurantId: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const menu = useQuery(trpc.kitchen.menu.queryOptions({ restaurantId }));
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: trpc.kitchen.menu.queryKey() });
  const setAvailable = useMutation(
    trpc.kitchen.setItemAvailable.mutationOptions({ onSuccess: refresh }),
  );
  const addCategory = useMutation(
    trpc.kitchen.addCategory.mutationOptions({ onSuccess: refresh }),
  );
  const [editing, setEditing] = useState<{
    category: Category;
    item: Item | null;
  } | null>(null);
  const [choices, setChoices] = useState<Item | null>(null);
  const [newCategory, setNewCategory] = useState("");

  return (
    <>
      <Link href="/kitchen" className="text-muted-foreground text-sm">
        ← Orders
      </Link>
      <h1 className="mt-2 text-3xl font-bold">Menu</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        Switch an item off when you run out. It shows as sold out and comes back
        when you switch it on.
      </p>

      {menu.isLoading ? (
        <p className="text-muted-foreground mt-6 text-sm">Loading menu…</p>
      ) : null}
      {menu.data?.length === 0 ? (
        <div className="mt-6">
          <Empty title="Your menu is empty">
            Add a section below, such as Mains or Drinks, then add items to it.
          </Empty>
        </div>
      ) : null}

      {menu.data?.map((c) => (
        <section key={c.id} className="mt-8">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold">{c.name}</h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditing({ category: c, item: null })}
            >
              Add item
            </Button>
          </div>
          <ul className="mt-3 flex flex-col divide-y rounded-xl border">
            {c.items.length === 0 ? (
              <li className="text-muted-foreground px-4 py-4 text-sm">
                No items in this section yet.
              </li>
            ) : null}
            {c.items.map((i) => (
              <li key={i.id} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {i.name}
                    {!i.isAvailable ? <Chip tone="amber">Sold out</Chip> : null}
                  </p>
                  <p className="text-muted-foreground truncate text-sm">
                    {[
                      i.description,
                      i.optionSummary && `Choices: ${i.optionSummary}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <span className="tabular-nums">
                  {formatCents(i.priceCents)}
                </span>
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => setEditing({ category: c, item: i })}
                >
                  Edit
                </Button>
                <Button variant="quiet" size="sm" onClick={() => setChoices(i)}>
                  Choices
                </Button>
                <Switch
                  label={`${i.name} available`}
                  checked={i.isAvailable}
                  onChange={(isAvailable) =>
                    setAvailable.mutate({
                      restaurantId,
                      itemId: i.id,
                      isAvailable,
                    })
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      ))}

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
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            placeholder="Desserts"
          />
        </Field>
        <Button type="submit" variant="ghost" disabled={addCategory.isPending}>
          Add section
        </Button>
      </form>

      {choices ? (
        <OptionsForm
          restaurantId={restaurantId}
          item={choices}
          onDone={() => setChoices(null)}
        />
      ) : null}
      {editing ? (
        <ItemForm
          restaurantId={restaurantId}
          category={editing.category}
          item={editing.item}
          onDone={() => setEditing(null)}
        />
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
