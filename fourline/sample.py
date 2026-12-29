"""Fictional jobs for the dashboard tour. No repository or provider access."""
from datetime import datetime, timedelta, timezone


def examples():
    anchor = datetime.now(timezone.utc).replace(microsecond=0)

    def job(issue, name, title, stage, age, risk, files, story, plan="", comparison="",
            *, retry=False, verdict="", area="backend"):
        end = anchor - timedelta(minutes=age)
        actions = ["created", "intake", "story"]
        notes = {"intake": {"risk": risk}, "story": {"summary": story}}
        if plan:
            notes["plan"] = {"summary": plan}
            actions += ["approved-story", "plan"]
        if files:
            actions += ["approved-plan", area, "tests", "approved-checks", "checks"]
        if retry:
            actions += ["repair", "approved-checks", "checks"]
        if verdict:
            actions.append("review")
            notes["review"] = {"summary": verdict, "planChanges": comparison}
            if risk != "low":
                actions.append("security")
                notes["security"] = {"summary": "Existing access checks remain in place."}
            if area == "frontend":
                actions.append("accessibility")
                notes["accessibility"] = {"summary": "The announcement is part of the existing live region."}
        if stage == "committed":
            actions.append("approved-commit")
        history = []
        for i, action in enumerate(actions):
            at = end - timedelta(seconds=42 * (len(actions) - i - 1))
            event = {"action": action, "at": at.isoformat()}
            if action == "checks":
                success = stage != "blocked" and (not retry or i == len(actions) - 1 - actions[::-1].index("checks"))
                event.update(passed=success, commands=[{"seconds": 18.4 if success else 12.6}])
            elif action != "created" and not action.startswith("approved-"):
                tool = "codex" if action in ("review", "security", "accessibility") else "claude"
                event.update(provider=tool, seconds=7 + i)
            history.append(event)
        return {"issue": issue, "id": name, "request": title, "stage": stage,
                "base": "471bc85ef1da", "branch": "fourline/" + name, "touched": files,
                "commit": "bf714937f018" if stage == "committed" else None,
                "round": 2 if retry else 1, "updated": end.isoformat(),
                "outputs": notes, "history": history}

    return [
        job(148, "order-retries", "Prevent duplicate orders on retry", "approve-commit", 2,
            "medium", ["src/Orders/Checkout.cs", "src/Orders/OrderStore.cs",
                       "tests/Orders/CheckoutTests.cs", "tests/Orders/RetryTests.cs"],
            "A second checkout with the same request ID returns the original order. "
            "Two customers can use the same request ID independently.",
            "Scope request IDs by customer. Reuse the order store’s unique index. "
            "Test sequential retries and simultaneous requests.",
            "Concurrency tests moved into RetryTests.cs so the existing checkout fixture stays small. "
            "The public API is unchanged.", retry=True,
            verdict="Both retry paths return a single order. The new tests cover cross-customer isolation."),
        job(147, "cart-badge", "Announce cart updates to screen readers", "accessibility", 9,
            "low", ["web/CartBadge.tsx", "web/CartBadge.test.tsx"],
            "Announce a quantity change once without moving keyboard focus.",
            "Update the live region after a cart change and add a component test.", area="frontend"),
        job(146, "invoice-csv", "Export filtered invoices as CSV", "approve-plan", 18,
            "medium", [], "Export only the signed-in customer’s filtered rows.",
            "Share the invoice query with the list view. Test quoting, permissions and empty results."),
        job(145, "stock-sync", "Reconcile stock after cancellations", "blocked", 33,
            "high", ["src/Stock/Release.cs", "tests/Stock/ReleaseTests.cs"],
            "Return a reservation to stock exactly once after a cancellation.",
            "Update the reservation and available count together. Repeat the same cancellation in a test."),
        job(144, "delivery-date", "Show the earliest delivery date", "committed", 65,
            "low", ["src/Delivery/Estimate.cs", "tests/Delivery/EstimateTests.cs"],
            "Show the first available weekday in the warehouse time zone.",
            "Reuse the calendar and cover weekend cutoffs.", "No change to the approved plan.",
            verdict="Friday cutoff and Monday delivery cases are covered."),
        job(143, "search-filters", "Remember filters when returning to search", "committed", 124,
            "low", ["web/Filters.tsx", "web/Filters.test.tsx"],
            "Back navigation restores selected filters.",
            "Keep filter values in the URL. Test back navigation.", "Matches the planned URL approach.",
            verdict="The same URL restores selection without extra storage.", area="frontend"),
    ]
