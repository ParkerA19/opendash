"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { formatCents } from "@opendash/validators";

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
        {save.error ? <Notice tone="red">{save.error.message}</Notice> : null}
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
                      i.optionSummary && `Options: ${i.optionSummary}`,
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
