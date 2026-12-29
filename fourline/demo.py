"""A deterministic exercise in a brand new Git repo. No accounts or network."""
from __future__ import annotations

from pathlib import Path

from . import engine
from .core import Problem, atomic, dump, git
from .project import Project, defaults

TASK = ("Offer free standard shipping for orders of 5,000 cents or more. "
        "Keep the existing 450-cent fee below the threshold.")
BASE = """def shipping_fee(total_cents):
    return 0 if total_cents > 5000 else 450
"""
TESTS = """import unittest
from shipping import shipping_fee


class ShippingTests(unittest.TestCase):
    def test_below(self):
        self.assertEqual(shipping_fee(4999), 450)

    def test_above(self):
        self.assertEqual(shipping_fee(5001), 0)
"""


def fixture(job, role, message):
    """The exercise deliberately misses the first fix to demonstrate a real red gate."""
    responses = {
        "intake": {"decision": "accept", "risk": "medium", "area": "backend",
                   "summary": "shipping.py compares integer cents. The boundary is excluded."},
        "story": ("As a shopper I receive free shipping at the advertised threshold.\n\n"
                  "- AC1. 4,999 cents costs 450.\n- AC2. 5,000 cents costs zero.\n"
                  "- AC3. 5,001 cents remains free. No change to other fees."),
        "plan": ("Use an inclusive comparison in shipping_fee. Keep integer cents and the "
                 "public signature. Check below, at and above the threshold in test_shipping.py."),
        "backend": {"summary": "Document the rule. The boundary comparison still needs checking.",
                    "edits": [{"path": "shipping.py", "before": "    return 0",
                               "after": "    # Standard shipping is free from 5,000 cents.\n    return 0"}]},
        "tests": {"summary": "Added test_exact for AC2. test_below and test_above cover AC1 and AC3.",
                  "edits": [{"path": "test_shipping.py", "before": "    def test_above(self):",
                             "after": "    def test_exact(self):\n        self.assertEqual(shipping_fee(5000), 0)\n\n    def test_above(self):"}]},
        "repair": {"summary": "Changed > to >= so a 5,000-cent order also qualifies.",
                   "edits": [{"path": "shipping.py", "before": "total_cents > 5000",
                              "after": "total_cents >= 5000"}]},
        "review": {"summary": "The staged comparison and three boundary tests match AC1–AC3.",
                   "planChanges": "The repair completed the planned comparison. No extra scope.",
                   "verdict": "pass"},
        "security": {"summary": "The edit only changes a comparison. No new data access or logging.",
                     "verdict": "pass"}}
    value = responses[role]
    return (value if isinstance(value, str) else dump(value)), {}


def run(path):
    path = Path(path).resolve()
    if path.exists():
        raise Problem(f"{path} exists. Choose a new directory with demo --dir.")
    if any((p / ".git").exists() for p in path.parents):
        raise Problem("Choose a demo directory outside an existing Git repository.")
    path.mkdir(parents=True)
    git(path, "init", "-b", "main")
    for key, value in (("user.name", "Fourline demo"), ("user.email", "demo@example.invalid"),
                       ("commit.gpgsign", "false"), ("core.autocrlf", "false")):
        git(path, "config", "--local", key, value)
    atomic(path / "shipping.py", BASE)
    atomic(path / "test_shipping.py", TESTS)
    atomic(path / ".gitignore", "__pycache__/\n")
    atomic(path / ".fourline/config.json", dump(defaults("python", "manual")))
    atomic(path / ".fourline/context.md", "Use whole cents. Keep the public API stable.\n")
    git(path, "add", ".")
    git(path, "commit", "-m", "Set up shipping example")
    project = Project(path)
    name = "free-shipping"
    engine.create(project, name, TASK, include=("shipping.py", "test_shipping.py"))
    print("Offline demo • scripted responses and approvals • real Git and unittest")
    for step in (None, "story", "plan", "checks", "checks", "commit"):
        job = engine.operate(project, name, step=step, invoke=fixture)
        print(f"  {step or 'start':<8} -> {job['stage']:<17}  round {job['round']}")
    if job["stage"] != "committed" or job["round"] != 2:
        raise Problem("Demo did not complete as expected. Inspect the check logs.")
    return project, job
