"""A Home Assistant instance talking to a real, throwaway Actual server.

Start an empty server (26.12 or later), then point the tests at it:

    ACTUAL_DATA_DIR=$(mktemp -d) ACTUAL_PORT=5777 npx @actual-app/sync-server
    ACTUAL_TEST_URL=http://127.0.0.1:5777 pytest
"""

import datetime
import os
import time
import uuid

import httpx
import pytest
from actual import Actual
from actual.queries import (
    create_account,
    create_budget,
    create_category,
    create_transaction,
)

URL = os.environ.get("ACTUAL_TEST_URL")
PASSWORD = os.environ.get("ACTUAL_TEST_PASSWORD", "test-password")

if not URL:
    collect_ignore_glob = ["test_*.py"]


@pytest.fixture(autouse=True)
def _enable(enable_custom_integrations, socket_enabled):
    yield


def _respect_rate_limit():
    """The server allows 500 requests a minute, and building budgets takes many."""
    headers = httpx.get(f"{URL}/info").headers
    if int(headers.get("RateLimit-Remaining", 500)) < 300:
        time.sleep(int(headers.get("RateLimit-Reset", 60)) + 1)


class Server:
    """A fresh budget, seen through the server password rather than the key."""

    def __init__(self, encryption_password=None):
        _respect_rate_limit()
        self.url = URL
        today = datetime.date.today()
        month = today.replace(day=1)
        with Actual(URL, password=PASSWORD, bootstrap=True) as actual:
            actual.create_budget(f"Household {uuid.uuid4().hex[:8]}")
            session = actual.session
            checking = create_account(session, "Checking")
            create_account(session, "Car Loan", off_budget=True)
            groceries = create_category(session, "Groceries", "Usual Expenses")
            dining = create_category(session, "Dining Out", "Usual Expenses")
            salary = create_category(session, "Salary", "Income")
            create_transaction(
                session, month, checking, "Employer", category=salary, amount=5000
            )
            create_budget(session, month, groceries, 600)
            create_transaction(
                session, month, checking, "Market", category=groceries, amount=-650
            )
            create_transaction(session, today, checking, "Mystery", amount=-20)
            actual.commit()
            actual.upload_budget()
            if encryption_password:
                actual.encrypt(encryption_password)
            self.file_id = actual.file.file_id
            self.name = actual.file.name
            self.checking, self.groceries, self.dining = (
                checking.id,
                groceries.id,
                dining.id,
            )
            response = httpx.post(
                f"{URL}/api-keys",
                headers={"X-ACTUAL-TOKEN": actual._token},
                json={"name": "test", "fileIds": [self.file_id]},
            )
            response.raise_for_status()
            self.key = response.json()["data"]["key"]
            self.key_id = response.json()["data"]["id"]
        self.encryption_password = encryption_password

    def client(self):
        return Actual(
            URL,
            password=PASSWORD,
            file=self.file_id,
            encryption_password=self.encryption_password,
        )

    def revoke(self):
        with self.client() as actual:
            httpx.delete(
                f"{URL}/api-keys/{self.key_id}",
                headers={"X-ACTUAL-TOKEN": actual._token},
            ).raise_for_status()


@pytest.fixture
async def server(hass):
    return await hass.async_add_executor_job(Server)


@pytest.fixture
def mock_bluetooth_adapters():
    """Nothing here uses Bluetooth, and the plugin's mock lags habluetooth."""
    yield
