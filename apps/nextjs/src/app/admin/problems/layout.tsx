import { pageTitle } from "~/components/title";

export const metadata = pageTitle("Problems");

export default function Layout(props: { children: React.ReactNode }) {
  return props.children;
}
