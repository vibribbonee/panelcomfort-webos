"""Adding a TV by its address from the setup form, and unloading it again."""
from __future__ import annotations

from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant_custom_component.common import MockModule, mock_integration

from custom_components.panelcomfort.const import DOMAIN

from .test_coordinator import BASE, DEVICE, HOST, PORT, STATUS, _entry, _setup

FLOW = "custom_components.panelcomfort.config_flow"


@pytest.fixture(autouse=True)
def _offline(hass):
    mock_integration(hass, MockModule("ssdp"))
    with patch(f"{FLOW}.async_discover_devices", return_value=[]):
        yield


async def test_add_a_tv_by_its_address(hass):
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert result["step_id"] == "user", "nothing found by itself, so it asks for the address"

    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"host": "8.8.8.8", "port": PORT})
    assert result["errors"] == {"base": "invalid_host"}, "only a TV on the home network"

    with patch(f"{FLOW}.async_probe_host", return_value=None):
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {"host": HOST, "port": PORT})
    assert result["errors"] == {"base": "cannot_connect"}

    device = {"host": HOST, "port": PORT, "device_id": DEVICE}
    with patch(f"{FLOW}.async_probe_host", return_value=device):
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {"host": HOST, "port": PORT})
    assert result["step_id"] == "confirm"
    with patch("custom_components.panelcomfort.async_setup_entry", return_value=True):
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["result"].unique_id == DEVICE
    assert result["data"]["host"] == HOST


async def test_unloads_cleanly_and_sets_up_again(hass, aioclient_mock):
    aioclient_mock.get(BASE, json=STATUS)
    entry = _entry()
    await _setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED
    movie = "switch.panelcomfort_tv_movie_mode"
    assert hass.states.get(movie).state == "off"

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.NOT_LOADED
    assert hass.states.get(movie).state == "unavailable"
    await _setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED
