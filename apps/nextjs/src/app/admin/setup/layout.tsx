import { pageTitle } from "~/components/title";

export const metadata = pageTitle("Setup");

export default function Layout(props: { children: React.ReactNode }) {
  return props.children;
}
