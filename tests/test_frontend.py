"""Lightweight contract tests for the bundled Lovelace card."""

from pathlib import Path


def test_card_registers_and_uses_both_websocket_commands() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert 'customElements.define("smart-energy-scheduler-card"' in source
    assert "smart_energy_scheduler/get_plan" in source
    assert "smart_energy_scheduler/subscribe_plan" in source
    assert 'smart_energy_scheduler", "set_override' in source


def test_card_caps_horizon_at_48_hours() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert "Math.min(48" in source


def test_price_plan_card_colors_device_on_hours() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert 'customElements.define("smart-energy-price-plan-card"' in source
    assert "Planeeritud ON" in source
    assert 'active ? "#25a244" : "#f59e0b"' in source
    assert "_overlappingSlots(device, hour)" in source
    assert "segmentRect(slotStart, slotEnd" in source
    assert "new Date(slot.end" in source


def test_price_plan_card_uses_ha_time_format_and_actual_history() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert 'locale.time_format === "24"' in source
    assert 'type: "history/history_during_period"' in source
    assert "Tegelikult ON" in source
    assert "möödunud OFF" in source
    assert 'hourCycle: "h23"' in source


def test_price_plan_card_keeps_hour_labels_readable_with_horizontal_scroll() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert "hours.length * 17" in source
    assert 'style="width:${width}px"' in source
    assert ".hour-label{font-size:12px" in source
    assert "currentX - scroll.clientWidth / 2" in source
    assert "_centeredHourKey" in source
    assert "_scheduleHourCenter" in source
    assert "3600000 - Date.now() % 3600000" in source
    assert 'class="hour-label"' in source
    assert 'transform="rotate(-90 ${x} ${labelY})"' in source
    assert 'text-anchor="middle" dominant-baseline="central"' in source
    assert 'dominant-baseline="central"' in source
    assert 'class="y-axis"' in source
    assert ".y-axis{position:absolute;z-index:2;left:0;top:0;width:28px" in source
    assert "box-shadow:3px 0 5px" not in source
    assert "const left = 32, right = 8" in source
    assert "margin:var(--ha-space-3,12px) 0 0 -8px" in source


def test_timeline_cards_use_hour_only_labels_and_narrow_bars() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert "return this._formatHour(date);" in source
    assert "step * .86" in source
    assert "minmax(8px, 1fr)" in source
    assert ".chart,.blocks{display:grid;gap:2px;min-width:480px}" in source
    assert "padding-bottom:22px" in source
    assert "bottom:2px" in source
    assert "color:#000" in source
    assert ".price,.pv{position:absolute" in source
    assert "background:rgba(251,192,45,.38)" in source
    assert 'pvHeight > .1 ? "" : "display:none"' in source
    assert "läbipaistev kollane kiht: PV prognoos" in source
    assert "text-shadow:" not in source
    assert "stroke:rgba(0,0,0" not in source
    assert "const barBottom = Math.max" in source
    assert "const labelY = barBottom - 10" in source
    assert "Math.abs(baseline - valueY) >= 18" in source
    assert 'labelOnBar ? "on-bar" : "off-bar"' in source
    assert ".hour-label.off-bar{fill:#000}" in source
    assert "rotate(-90deg)" in source
    assert 'class="hour-label"' in source


def test_scheduler_card_centers_current_hour_and_keeps_controls_visible() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert "_centerCurrentHour(hours, previousScrollLeft)" in source
    assert "current.offsetLeft + current.offsetWidth / 2 - scroll.clientWidth / 2" in source
    assert "const previousScrollLeft" in source
    assert "_restoreManualScroll(scroll, previousScrollLeft)" in source
    assert "this._manualScrollUntil = Date.now() + 120000" in source
    assert "this._manualScrollLeft = scroll.scrollLeft" in source
    assert 'addEventListener("scroll", () =>' in source
    assert "if (this._manualScrollTimer) clearTimeout" in source
    assert "}, 120050);" in source
    assert 'addEventListener("pointerdown", markManualScroll' in source
    assert "if (this._centeredHourKey === currentHourKey) return" not in source
    assert "if (this._centeredHourKey !== currentHourKey)" not in source
    assert ".device-head{display:flex;justify-content:flex-start" in source
    assert "position:sticky;left:0" in source
    assert "_planGradient(device, h)" in source
    assert "_plannedRanges(device, h)" in source


def test_price_plan_card_marks_current_hour_without_bar_outline() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert 'class="current-marker"' in source
    assert "Praegune tund" in source
    assert 'stroke-width="${current ? 3 : 0}"' not in source
    assert "tulba kõrgus: ostuhind" not in source
    assert "_formatDate" not in source
    assert 'class="date"' not in source


def test_heating_curve_card_is_editable_and_shows_forecast_points() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert 'customElements.define("smart-energy-heating-curve-card"' in source
    assert '"update_device_settings"' in source
    assert "apparent_temperatures" in source
    assert "required_hours" in source
    assert 'data-setting="${key}"' in source
    assert "<ha-slider" in source
    assert "<ha-switch" in source
    assert "<ha-button" in source
    assert "<button" not in source
    assert 'type="range"' not in source
    assert 'type="checkbox"' not in source
    assert ".chart{overflow:hidden" in source
    assert "min-width:560px" not in source
    assert 'class="axis-label"' in source
    assert 'class="saved-curve"' in source
    assert 'class="preview-curve"' in source
    assert "liugurite eelvaade" in source
    assert 'querySelector(".preview-curve")' in source
    assert ".axis-label{font-size:16px" in source
    assert "--ha-card-header-font-family" in source
    assert "--ha-card-header-font-size" in source
    assert '"always_on_below_eur_mwh"' in source
    assert '"always_off_above_eur_mwh"' in source
    assert '"Alati sees hinnaga kuni", 0, 1000' in source
    assert '"Alati väljas hinnaga alates", 0, 1000' in source
    assert 'data-choice-setting="planning_step_minutes"' in source
    assert 'data-planning-step="15"' in source
    assert 'data-planning-step="60"' in source
    assert '"planning_step_minutes", "Planeerimise samm", 15, 60, 45' not in source
    assert "15 min lubab algusi :00/:15/:30/:45" in source
    assert 'data-enable="${key}"' in source
    assert "Päeva miinimumtunnid võivad" in source


def test_plan_cards_show_winter_badge_while_pv_is_ignored() -> None:
    source = (
        Path(__file__).parents[1]
        / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    ).read_text()
    assert "_winterBadge()" in source
    assert "winter?.active" in source
    assert "TALVEREŽIIM" in source
    assert source.count('<div class="badges">${this._winterBadge()}') == 2


def test_power_history_keeps_measured_parts_of_interrupted_quarter() -> None:
    import subprocess

    card = Path(__file__).parents[1] / "custom_components/smart_energy_scheduler/frontend/smart-energy-scheduler-card.js"
    subprocess.run(
        [
            "node", "-e", """
            const assert = require("node:assert/strict");
            global.HTMLElement = class {};
            global.window = {};
            const cards = {};
            global.customElements = {define: (name, card) => cards[name] = card};
            require(process.argv[1]);
            const card = new cards["smart-energy-price-plan-card"]();
            card.config = {};
            card._hass = {states: {}};
            const t = Date.parse("2026-01-01T10:00:00Z");
            card._history = {meter: [[0, "1200"], [5, "unavailable"], [10, "2400"]]
                .map(([min, s]) => ({lu: t / 1000 + min * 60, s}))};
            const [hour] = card._powerHistory([{start: new Date(t).toISOString()}],
                {power_sensor: "meter"}, t + 900000);
            assert.deepEqual(hour.samples, [
                {start: 0, end: 5/60, value: 1200},
                {start: 10/60, end: 15/60, value: 2400}
            ]);
            assert.equal(hour.wh, 300);
            assert.equal(hour.partial, true);

            card.config.energy_entity = "energy";
            card._hass.states.energy = {attributes: {unit_of_measurement: "kWh"}};
            card._history.energy = [[0, "50"], [20, "unavailable"], [60, "51.5"],
                [65, "0"], [75, "0.25"]].map(([min, s]) => ({lu: t / 1000 + min * 60, s}));
            const hours = [0, 1, 2].map(i => ({
                start: new Date(t + i * 3600000).toISOString(), import_eur_mwh: 200
            }));
            const now = t + 75 * 60000;
            const totals = card._energyHistory(hours, now);
            assert.deepEqual(totals.map(h => h.wh), [1500, 250, 0]);
            assert.equal(totals[1].partial, true);
            const chart = card._powerChart(hours, {}, now, 0, 10, 0, 100);
            assert.match(chart.details[0], /1,5 kWh · ≈ 0,3 €/);
            assert.equal(chart.details[2], undefined);
            assert.equal(totals[0].samples.length, 0); // No invented split across an outage.
            assert.equal(totals[1].samples[0].value, 1500);
            card._hass.config = {time_zone: "UTC"};
            card._hass.states.energy.attributes.unit_of_measurement = "Wh";
            card._history.energy = [0, 500, 750, 750, 1000, 1250]
                .map((s, i) => ({lu: t / 1000 + i * 900, s}));
            const measured = card._energyHistory(hours, now);
            assert.deepEqual(measured[0].samples.map(p => p.value), [2000, 1000, 0, 1000]);
            const result = card._powerChart(hours, {}, now, 0, 10, 0, 100);
            assert.match(result.axis, />kW</);
            assert.match(result.summary, /1,25 kWh · ≈ 0,25 €/);
            assert.match(result.details[0], /1 kWh · ≈ 0,2 €/);
            assert.match(result.details[0], /10:15 · 0,25 kWh · ≈ 0,05 €/);
            assert.match(result.details[1], /0,25 kWh .*seni/);
            """, str(card),
        ],
        check=True,
    )
