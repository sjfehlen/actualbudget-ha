"""Constants for the Actual Budget integration."""

DOMAIN = "actualbudget_ha"

CONF_URL = "url"
CONF_API_KEY = "api_key"
CONF_FILE_ID = "file_id"
CONF_VERIFY_SSL = "verify_ssl"
CONF_ENCRYPTION_PASSWORD = "encryption_password"
CONF_CURRENCY = "currency"

OPT_SCAN_INTERVAL = "scan_interval"
OPT_ADMIN_ONLY = "admin_only"
OPT_ALLOW_EDITS = "allow_edits"
OPT_REPAIRS = "uncategorized_repairs"
OPT_NOTIFICATIONS = "notifications"

DEFAULT_SCAN_INTERVAL = 15  # minutes
DEFAULT_ADMIN_ONLY = True
DEFAULT_ALLOW_EDITS = True
DEFAULT_REPAIRS = False

SIGNAL_UPDATED = f"{DOMAIN}_updated"
