import type { Metadata } from "next";
import ExpenseTracker from "../components/ExpenseTracker";

export const metadata: Metadata = {
  title: "Expense tracker",
  description: "Track monthly expenses by category.",
};

export default function HomePage() {
  return <ExpenseTracker />;
}
