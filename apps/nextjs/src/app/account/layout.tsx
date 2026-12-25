import { pageTitle } from "~/components/title";

export const metadata = pageTitle("Your account");

export default function Layout(props: { children: React.ReactNode }) {
  return props.children;
}
