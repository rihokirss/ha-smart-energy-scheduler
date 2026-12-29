class SmartEnergySchedulerCard extends HTMLElement {
  setConfig(config) {
    this.config = { title: "Smart Energy Scheduler", hours: 48, ...config };
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `<ha-card><div class="loading">Laadin energiaplaani…</div></ha-card>`;
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._loaded) {
      this._loaded = true;
      this._load();
    }
  }

  async _load() {
    try {
      const response = await this._hass.callWS({
        type: "smart_energy_scheduler/get_plan",
        ...(this.config.entry_id ? { entry_id: this.config.entry_id } : {}),
      });
      this.data = Array.isArray(response) ? response[0] : response;
      if (this._prepareData) await this._prepareData();
      this._render();
      this._unsubscribe = await this._hass.connection.subscribeMessage(
        async (data) => {
          this.data = data;
          if (this._prepareData) await this._prepareData();
          this._render();
        },
        {
          type: "smart_energy_scheduler/subscribe_plan",
          ...(this.config.entry_id ? { entry_id: this.config.entry_id } : {}),
        },
      );
    } catch (err) {
      this.shadowRoot.innerHTML = `<ha-card><div class="error">Plaani laadimine ebaõnnestus: ${this._escape(err.message || err)}</div></ha-card>`;
    }
  }

  disconnectedCallback() {
    if (this._unsubscribe) this._unsubscribe();
    if (this._hourCenterTimer) clearTimeout(this._hourCenterTimer);
    if (this._manualScrollTimer) clearTimeout(this._manualScrollTimer);
  }

  getCardSize() { return 6; }

  static getStubConfig() { return { title: "Smart Energy Scheduler", hours: 48 }; }

  _escape(value) {
    return String(value ?? "").replace(/[&<>'"]/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
    })[char]);
  }

  _winterBadge() {
    const winter = this.data?.solar_winter;
    if (!winter?.active) return "";
    const day = ([month, date]) => `${String(date).padStart(2, "0")}.${String(month).padStart(2, "0")}`;
    return `<span class="badge winter" title="Päikeseenergiat ei arvestata ${day(winter.start)}–${day(winter.end)}">TALVEREŽIIM</span>`;
  }

  _color(price, min, max) {
    const ratio = max === min ? 0.5 : Math.max(0, Math.min(1, (price - min) / (max - min)));
    return `hsl(${120 - ratio * 120} 70% 42%)`;
  }

  _useAmPm() {
    const locale = this._hass?.locale || {};
    if (locale.time_format === "12") return true;
    if (locale.time_format === "24") return false;
    const language = locale.time_format === "language" ? locale.language : undefined;
    return new Date("2023-01-01T22:00:00").toLocaleString(language).includes("10");
  }

  _formatTime(date) {
    return this._formatHour(date);
  }

  _formatHour(date) {
    const locale = this._hass?.locale || {};
    const options = { hour: "2-digit", hourCycle: "h23" };
    if (locale.time_zone === "server" && this._hass?.config?.time_zone) {
      options.timeZone = this._hass.config.time_zone;
    }
    return new Intl.DateTimeFormat(locale.language, options).format(date);
  }

  _formatClock(date) {
    const locale = this._hass?.locale || {};
    const options = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    if (locale.time_zone === "server" && this._hass?.config?.time_zone) {
      options.timeZone = this._hass.config.time_zone;
    }
    return new Intl.DateTimeFormat(locale.language, options).format(date);
  }

  _overlappingSlots(device, hour) {
    const start = new Date(hour.start).getTime();
    const end = new Date(hour.end || start + 3600000).getTime();
    return (device.plan?.hours || []).filter((slot) => {
      const slotStart = new Date(slot.start).getTime();
      const slotEnd = new Date(slot.end || slotStart + 3600000).getTime();
      return slotStart < end && slotEnd > start;
    });
  }

  _effectiveForHour(device, hour) {
    const slots = this._overlappingSlots(device, hour);
    if (!slots.length) return hour.import_eur_mwh;
    let weighted = 0, duration = 0;
    slots.forEach((slot) => {
      const start = new Date(slot.start).getTime();
      const end = new Date(slot.end || start + 3600000).getTime();
      const milliseconds = Math.max(0, end - start);
      weighted += Number(slot.effective_eur_mwh) * milliseconds;
      duration += milliseconds;
    });
    return duration ? weighted / duration : hour.import_eur_mwh;
  }

  _plannedRanges(device, hour) {
    const slots = this._overlappingSlots(device, hour).filter((slot) => slot.active);
    const ranges = [];
    slots.forEach((slot) => {
      const start = new Date(slot.start).getTime();
      const end = new Date(slot.end || start + 3600000).getTime();
      const previous = ranges.at(-1);
      if (previous && previous[1] === start) previous[1] = end;
      else ranges.push([start, end]);
    });
    return ranges.map(([start, end]) =>
      `${this._formatClock(new Date(start))}–${this._formatClock(new Date(end))}`
    ).join(", ");
  }

  _planGradient(device, hour) {
    const hourStart = new Date(hour.start).getTime();
    const hourEnd = new Date(hour.end || hourStart + 3600000).getTime();
    const duration = Math.max(1, hourEnd - hourStart);
    const stops = [];
    this._overlappingSlots(device, hour).forEach((slot) => {
      const start = Math.max(hourStart, new Date(slot.start).getTime());
      const end = Math.min(hourEnd, new Date(slot.end || start + 3600000).getTime());
      const left = (start - hourStart) / duration * 100;
      const right = (end - hourStart) / duration * 100;
      const color = slot.active ? "var(--primary-color,#03a9f4)" : "var(--divider-color,#ddd)";
      stops.push(`${color} ${left}%`, `${color} ${right}%`);
    });
    return stops.length ? `linear-gradient(to right,${stops.join(",")})` : "var(--divider-color,#ddd)";
  }

  async _override(deviceId, mode) {
    const data = { device_id: deviceId, mode, entry_id: this.data.entry_id };
    if (mode !== "auto") data.until = new Date(Date.now() + 2 * 3600000).toISOString();
    await this._hass.callService("smart_energy_scheduler", "set_override", data);
  }

  _scheduleHourCenter() {
    if (this._hourCenterTimer) clearTimeout(this._hourCenterTimer);
    const delay = 3600000 - Date.now() % 3600000 + 250;
    this._hourCenterTimer = setTimeout(() => {
      this._centeredHourKey = null;
      this._render();
    }, delay);
  }

  _bindTimelineInteraction(scroll) {
    const markManualScroll = () => {
      this._manualScrollUntil = Date.now() + 120000;
      this._manualScrollLeft = scroll.scrollLeft;
      if (this._manualScrollTimer) clearTimeout(this._manualScrollTimer);
      this._manualScrollTimer = setTimeout(() => {
        this._manualScrollUntil = 0;
        this._manualScrollLeft = null;
        this._render();
      }, 120050);
    };
    scroll.addEventListener("pointerdown", markManualScroll, { passive: true });
    scroll.addEventListener("touchstart", markManualScroll, { passive: true });
    scroll.addEventListener("wheel", markManualScroll, { passive: true });
    scroll.addEventListener("keydown", markManualScroll);
    scroll.addEventListener("scroll", () => {
      if (Date.now() < (this._manualScrollUntil || 0)) {
        this._manualScrollLeft = scroll.scrollLeft;
      }
    }, { passive: true });
  }

  _restoreManualScroll(scroll, previousScrollLeft) {
    this._bindTimelineInteraction(scroll);
    if (Date.now() < (this._manualScrollUntil || 0) && Number.isFinite(previousScrollLeft)) {
      scroll.scrollLeft = Number.isFinite(this._manualScrollLeft)
        ? this._manualScrollLeft
        : previousScrollLeft;
      return true;
    }
    return false;
  }

  _centerCurrentHour(hours, previousScrollLeft = null) {
    const now = Date.now();
    const currentHourKey = Math.floor(now / 3600000);
    requestAnimationFrame(() => {
      const scroll = this.shadowRoot.querySelector(".scroll");
      const currentIndex = hours.findIndex((hour) => {
        const start = new Date(hour.start).getTime();
        return start <= now && now < start + 3600000;
      });
      if (scroll && !this._restoreManualScroll(scroll, previousScrollLeft) && currentIndex >= 0) {
        const current = scroll.querySelectorAll(".hour")[currentIndex];
        if (current) {
          scroll.scrollLeft = Math.max(
            0,
            current.offsetLeft + current.offsetWidth / 2 - scroll.clientWidth / 2,
          );
        }
      }
      this._centeredHourKey = currentHourKey;
    });
  }

  _render() {
    if (!this.data) return;
    const previousScrollLeft = this.shadowRoot.querySelector(".scroll")?.scrollLeft ?? null;
    const count = Math.max(1, Math.min(48, Number(this.config.hours) || 48));
    const hours = (this.data.hours || []).slice(0, count);
    const prices = hours.map((h) => h.import_eur_mwh);
    const min = Math.min(...prices, 0);
    const max = Math.max(...prices, 1);
    const columns = `repeat(${hours.length || 1}, minmax(8px, 1fr))`;
    const now = Date.now();
    const hourCells = hours.map((h) => {
      const date = new Date(h.start);
      const label = this._formatTime(date);
      const current = date.getTime() <= now && now < date.getTime() + 3600000;
      const title = `${date.toLocaleString()}\nOst ${h.import_eur_mwh.toFixed(1)} €/MWh\nMüük ${h.export_eur_mwh.toFixed(1)} €/MWh\nPV ${(h.pv_wh / 1000).toFixed(2)} kWh`;
      const pv = Math.min(100, h.pv_wh / Math.max(1, ...hours.map((x) => x.pv_wh)) * 100);
      const priceHeight = 22 + 30 * ((h.import_eur_mwh - min) / (max - min || 1));
      const pvHeight = pv * .28;
      return `<div class="hour ${current ? "current" : ""}" title="${this._escape(title)}">
        <div class="price" style="height:${priceHeight}px;background:${this._color(h.import_eur_mwh, min, max)}"></div>
        <div class="pv" style="height:${pvHeight}px;${pvHeight > .1 ? "" : "display:none"}"></div><span class="hour-label">${label}</span>
      </div>`;
    }).join("");
    const devices = Object.entries(this.data.devices || {}).map(([id, device]) => {
      const blocks = hours.map((h) => {
        const ranges = this._plannedRanges(device, h);
        return `<div class="block" style="background:${this._planGradient(device, h)}" title="${this._escape(ranges ? `Planeeritud ON ${ranges}` : "Planeeritud OFF")}"></div>`;
      }).join("");
      const actual = Object.values(device.state.actual_hours_by_day || {}).slice(-1)[0] || 0;
      return `<section class="device">
        <div class="device-head"><div><strong>${this._escape(device.name)}</strong><small>${actual.toFixed(1)} h · ${this._escape(device.state.reason)}</small></div>
        <div class="buttons"><ha-button size="s" variant="${device.state.override === "auto" ? "brand" : "neutral"}" appearance="${device.state.override === "auto" ? "filled" : "outlined"}" data-device="${id}" data-mode="auto">Auto</ha-button><ha-button size="s" variant="${device.state.override === "on" ? "brand" : "neutral"}" appearance="${device.state.override === "on" ? "filled" : "outlined"}" data-device="${id}" data-mode="on">ON 2h</ha-button><ha-button size="s" variant="${device.state.override === "off" ? "brand" : "neutral"}" appearance="${device.state.override === "off" ? "filled" : "outlined"}" data-device="${id}" data-mode="off">OFF 2h</ha-button></div></div>
        <div class="blocks" style="grid-template-columns:${columns}">${blocks}</div>
      </section>`;
    }).join("");
    const warnings = (this.data.warnings || []).map((item) => `<li>${this._escape(item)}</li>`).join("");
    this.shadowRoot.innerHTML = `<style>
      :host{display:block} ha-card{padding:var(--ha-space-4,16px);overflow:hidden}.top{display:flex;justify-content:space-between;align-items:center;gap:var(--ha-space-3,12px)}.card-title{color:var(--ha-card-header-color,var(--primary-text-color));font-family:var(--ha-card-header-font-family,inherit);font-size:var(--ha-card-header-font-size,var(--ha-font-size-2xl,24px));font-weight:var(--ha-font-weight-normal,400);letter-spacing:-.012em;line-height:var(--ha-line-height-expanded,1.5);margin:0}.badge{font-size:var(--ha-font-size-s,12px);padding:var(--ha-space-1,4px) var(--ha-space-2,8px);border-radius:var(--ha-border-radius-pill,999px);background:var(--warning-color,#f5a623);color:#111}.badge.live{background:var(--success-color,#43a047);color:#fff}.badges{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:var(--ha-space-1,4px)}.badge.winter{background:var(--info-color,#039be5);color:#fff}.error{padding:var(--ha-space-4,16px);color:var(--error-color,#db4437)}.warnings{font-size:var(--ha-font-size-s,12px);color:var(--secondary-text-color);margin:var(--ha-space-2,8px) 0}.chart,.blocks{display:grid;gap:2px;min-width:480px}.scroll{overflow-x:auto;padding-bottom:var(--ha-space-1,4px)}.hour{box-sizing:border-box;height:104px;padding-bottom:22px;position:relative}.price,.pv{position:absolute;left:0;right:0;bottom:22px;box-sizing:border-box}.price{min-height:3px;border-radius:3px 3px 0 0}.pv{z-index:1;background:rgba(251,192,45,.38);border-top:2px solid rgba(249,168,37,.85);pointer-events:none}.hour .hour-label{position:absolute;z-index:2;left:50%;bottom:2px;transform:translateX(-50%) rotate(-90deg);transform-origin:center;font-size:11px;font-weight:var(--ha-font-weight-medium,500);line-height:1;white-space:nowrap;color:#000}.hour.current::before{content:"";position:absolute;z-index:3;top:0;left:50%;transform:translateX(-50%);border-left:5px solid transparent;border-right:5px solid transparent;border-top:8px solid var(--error-color,#e53935)}.device{margin-top:var(--ha-space-4,16px)}.device-head{display:flex;justify-content:flex-start;align-items:center;gap:var(--ha-space-3,12px);margin-bottom:var(--ha-space-2,8px);position:sticky;left:0;z-index:2;width:max-content;max-width:100%;padding:var(--ha-space-1,4px) var(--ha-space-2,8px) var(--ha-space-1,4px) 0;background:var(--ha-card-background,var(--card-background-color,#fff))}.device small{display:block;color:var(--secondary-text-color);margin-top:2px}.buttons{display:flex;gap:var(--ha-space-1,4px);flex-wrap:wrap}.block{height:22px;border-radius:var(--ha-border-radius-sm,4px);background:var(--divider-color,#ddd)}.block.active{background:var(--primary-color,#03a9f4)}.legend{font-size:var(--ha-font-size-s,12px);color:var(--secondary-text-color);margin-top:var(--ha-space-2,8px)}@media(max-width:600px){.device-head{align-items:flex-start;flex-direction:column}}
    </style><ha-card>
      <div class="top"><h1 class="card-title">${this._escape(this.config.title)}</h1><div class="badges">${this._winterBadge()}<span class="badge ${this.data.shadow_mode ? "" : "live"}">${this.data.shadow_mode ? "VARIREŽIIM" : "JUHTIMINE AKTIIVNE"}</span></div></div>
      ${this.data.error ? `<div class="error">${this._escape(this.data.error)}</div>` : ""}
      ${warnings ? `<ul class="warnings">${warnings}</ul>` : ""}
      <div class="scroll"><div class="chart" style="grid-template-columns:${columns}">${hourCells}</div>${devices}</div>
      <div class="legend">Tulba värv ja kõrgus: ostuhind · läbipaistev kollane kiht: PV prognoos · sinine: seadme töötund</div>
    </ha-card>`;
    this.shadowRoot.querySelectorAll("ha-button[data-mode]").forEach((button) => {
      button.addEventListener("click", () => this._override(button.dataset.device, button.dataset.mode));
    });
    this._centerCurrentHour(hours, previousScrollLeft);
    this._scheduleHourCenter();
  }
}

customElements.define("smart-energy-scheduler-card", SmartEnergySchedulerCard);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "smart-energy-scheduler-card",
  name: "Smart Energy Scheduler",
  description: "48-hour price, solar, and controlled-device plan",
  preview: true,
});

class SmartEnergyPricePlanCard extends SmartEnergySchedulerCard {
  setConfig(config) {
    super.setConfig({ title: "Hind ja tööplaan", hours: 48, ...config });
  }

  set hass(hass) {
    const energyId = this.config.energy_entity;
    const previous = this._hass?.states?.[energyId];
    super.hass = hass;
    const readingState = hass.states?.[energyId];
    if (energyId && this._history && readingState && previous?.state !== readingState.state) {
      const events = this._history[energyId] ??= [];
      events.push({ state: readingState.state, last_updated: readingState.last_updated });
      this._render(true);
      return;
    }
    const value = this.shadowRoot?.querySelector(".meter-value .reading");
    const permission = this.shadowRoot?.querySelector(".relay-permission");
    if (value && permission) {
      const reading = this._displayPower();
      const label = this._relayPermission(this._selectedDevice()?.[1]);
      if (value.textContent !== reading) value.textContent = reading;
      if (permission.textContent !== label) permission.textContent = label;
    }
  }

  _relayPermission(device) {
    const state = this._hass?.states?.[device?.target_entity]?.state;
    if (state !== "on" && state !== "off") return "Tööluba teadmata";
    const allowed = device.inverted ? state === "off" : state === "on";
    return allowed ? "Tööluba sees" : "Tööluba väljas";
  }

  _displayPower() {
    const device = this._selectedDevice()?.[1];
    const sensor = this._hass?.states?.[this._meterId(device)];
    if (!sensor?.state?.trim()) return "–";
    const value = this._watts(sensor.state, device);
    if (!Number.isFinite(value)) return "–";
    const format = new Intl.NumberFormat(this._hass.locale?.language, {
      maximumFractionDigits: Math.abs(value) >= 1000 ? 2 : 0,
    });
    return Math.abs(value) >= 1000 ? `${format.format(value / 1000)} kW` : `${format.format(value)} W`;
  }

  _meterId(device) {
    return this.config.display_power_entity || device?.power_sensor;
  }

  _watts(state, device) {
    if (state == null || !String(state).trim()) return NaN;
    const id = this._meterId(device);
    const unit = this._hass.states[id]?.attributes?.unit_of_measurement;
    const factor = id === device.power_sensor ? Number(device.power_multiplier ?? 1)
      : unit === "kW" ? 1000 : unit === "W" || !unit ? 1 : NaN;
    return Number(state) * factor;
  }

  // Recorder states hold until the next event. Integrate by duration, not sample count.
  _powerHistory(hours, device, now) {
    const events = this._history?.[this._meterId(device)];
    if (!events?.length) return [];
    let index = 0, watts = NaN;
    const stamp = e => Number(e.lu ?? e.lc) * 1000 || Date.parse(e.last_updated || e.last_changed);
    return hours.map(hour => {
      const start = Date.parse(hour.start);
      const end = Math.min(now, start + 3600000);
      const samples = [];
      let wh = 0, covered = 0;
      for (let from = start; from < end; from += 900000) {
        const to = Math.min(end, from + 900000);
        let cursor = from, segmentStart = from, sum = 0;
        const finishSegment = () => {
          const duration = cursor - segmentStart;
          if (duration > 0) {
            samples.push({
              start: (segmentStart - start) / 3600000,
              end: (cursor - start) / 3600000,
              value: sum / duration,
            });
            wh += sum / 3600000;
            covered += duration;
          }
          sum = 0;
        };
        const accumulate = until => {
          if (Number.isFinite(watts)) {
            sum += watts * (until - cursor);
          } else {
            finishSegment();
            segmentStart = until;
          }
          cursor = until;
        };
        while (index < events.length) {
          const event = events[index];
          const next = stamp(event);
          if (next >= to) break;
          index++;
          if (!Number.isFinite(next)) continue;
          if (next > cursor) accumulate(next);
          watts = this._watts(event.s ?? event.state, device);
        }
        accumulate(to);
        finishSegment();
      }
      return { samples, wh, covered, partial: covered < end - start, current: end < start + 3600000 };
    });
  }

  _energyHistory(hours, now) {
    const id = this.config.energy_entity;
    const unit = this._hass.states[id]?.attributes?.unit_of_measurement;
    if (unit !== "kWh" && unit !== "Wh") return [];
    const hourMs = 3600000, quarterMs = 900000;
    const buckets = new Map(hours.map(hour => {
      const start = Date.parse(hour.start);
      return [start, { start, wh: 0, covered: 0, samples: [], quarters: new Map() }];
    }));
    let previous;
    for (const event of this._history?.[id] || []) {
      const raw = event.s ?? event.state;
      const wh = Number(raw) * (unit === "kWh" ? 1000 : 1);
      const time = Number(event.lu ?? event.lc) * 1000 || Date.parse(event.last_updated || event.last_changed);
      if (!String(raw ?? "").trim() || !Number.isFinite(wh) || !Number.isFinite(time) || time > now) continue;
      // Shelly reports the completed minute just after the clock ticks over.
      const boundary = Math.floor(time / quarterMs) * quarterMs;
      const stamp = time - boundary < 5000 ? boundary : time;
      if (previous && stamp < previous.stamp) continue;
      if (previous && stamp > previous.stamp && wh >= previous.wh) {
        const elapsed = stamp - previous.stamp;
        const delta = wh - previous.wh;
        // A cumulative reading spans outages. Avoid guessing how a long gap splits across hours.
        const sameHour = Math.floor(previous.stamp / hourMs) === Math.floor((stamp - 1) / hourMs);
        if (elapsed <= 300000 || sameHour || !delta) {
          for (let from = previous.stamp; from < stamp;) {
            const start = Math.floor(from / hourMs) * hourMs;
            const bucket = buckets.get(start);
            const to = Math.min(stamp, start + hourMs);
            if (bucket) {
              bucket.last = to;
              bucket.wh += delta * (to - from) / elapsed;
              bucket.covered += to - from;
              // Keep a known hourly total even when the meter cannot resolve its quarters.
              const sameQuarter = Math.floor(from / quarterMs) === Math.floor((to - 1) / quarterMs);
              if (elapsed <= 300000 || sameQuarter || !delta) {
                for (let cursor = from; cursor < to;) {
                  const q = Math.floor(cursor / quarterMs) * quarterMs;
                  const end = Math.min(to, q + quarterMs);
                  const part = bucket.quarters.get(q) || { first: cursor, wh: 0, covered: 0 };
                  part.wh += delta * (end - cursor) / elapsed;
                  part.covered += end - cursor;
                  part.last = end;
                  bucket.quarters.set(q, part);
                  cursor = end;
                }
              }
            }
            from = to;
          }
        }
      }
      previous = { stamp, wh };
    }
    return [...buckets.values()].map(bucket => {
      const current = bucket.start + hourMs > now;
      const end = Math.min(now - bucket.start, hourMs);
      for (const [q, part] of bucket.quarters) {
        bucket.samples.push({
          start: (part.first - bucket.start) / hourMs,
          end: (part.last - bucket.start) / hourMs,
          value: part.wh * hourMs / part.covered,
          minute: (q - bucket.start) / 60000,
          wh: part.wh,
          partial: part.covered < quarterMs,
        });
      }
      return { ...bucket, current, partial: bucket.covered + (current ? Math.min(90000, now - bucket.last) : 0) < end };
    });
  }

  _powerChart(hours, device, now, left, step, top, height, count = hours.length) {
    const energyMode = Boolean(this.config.energy_entity);
    const series = energyMode ? this._energyHistory(hours, now) : this._powerHistory(hours, device, now);
    const values = series.slice(0, count).flatMap(h => h.samples.map(s => s.value));
    if (!series.some(h => h.covered)) return null;
    const max = Math.max(0, ...values) || 1000, min = Math.min(0, ...values);
    const y = w => top + height * (max - w) / (max - min);
    const format = new Intl.NumberFormat("et-EE", { maximumFractionDigits: 3 });
    const details = [];
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone: this._hass.config?.time_zone });
    const today = day.format(now);
    const clock = new Intl.DateTimeFormat("et-EE", {
      timeZone: this._hass.config?.time_zone, hour: "2-digit", minute: "2-digit",
    });
    let dayWh = 0, dayCost = 0, dayCovered = 0, missingPrice = false;
    const costLabel = (wh, price) => Number.isFinite(price)
      ? ` · ≈ ${format.format(wh * price / 1e6)} €` : "";
    let line = "", lastX = -1, lastY;
    series.forEach((h, i) => {
      const visible = i < count ? h.samples : [];
      visible.forEach(({start, end, value}) => {
        const from = left + (i + start) * step;
        lastY = y(value);
        line += Math.abs(from - lastX) < 1e-8 ? `V${lastY}` : `M${from} ${lastY}`;
        lastX = left + (i + end) * step;
        line += `H${lastX}`;
      });
      if (!h.covered) return;
      const label = new Date(hours[i].start).toLocaleString("et-EE", {
        timeZone: this._hass.config?.time_zone, day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit",
      });
      const detail = `${label} · Tund kokku ${format.format(h.wh / 1000)} kWh${h.partial ? " (osalised andmed)" : h.current ? " (seni)" : ""}`;
      const price = hours[i].import_eur_mwh;
      if (day.format(Date.parse(hours[i].start)) === today) {
        dayWh += h.wh;
        dayCovered += h.covered;
        if (Number.isFinite(price)) dayCost += h.wh * price / 1e6;
        else missingPrice = true;
      }
      const quarters = energyMode ? h.samples.map(s =>
        `${clock.format(h.start + s.minute * 60000)} · ${format.format(s.wh / 1000)} kWh${costLabel(s.wh, price)}${s.partial ? " (osaline)" : ""}`
      ) : [];
      details[i] = this._escape([detail + costLabel(h.wh, price), ...quarters].join("\n"));
    });
    const first = hours.find(h => day.format(Date.parse(h.start)) === today);
    const incomplete = first && (!first.start.includes("T00:00") || now - Date.parse(first.start) > dayCovered + 90000);
    const euros = new Intl.NumberFormat("et-EE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const summary = dayCovered ? `Täna ${euros.format(dayWh / 1000)} kWh${missingPrice ? "" : ` · ≈ ${euros.format(dayCost)} €`}${incomplete ? " (osalised andmed)" : ""}` : "";
    const ticks = [0, .5, 1].map(ratio => {
      const kw = (max - ratio * (max - min)) / 1000;
      return `<span style="top:${top + ratio * height}px">${format.format(Number(kw.toPrecision(2)))}</span>`;
    }).join("");
    return {
      details, summary,
      axis: `<div class="power-axis"><span style="top:10px">kW</span>${ticks}</div>`,
      svg: !line ? "" : `<g class="power-trace" fill="none" stroke-linejoin="round" pointer-events="none">
        <path d="${line}" stroke="var(--ha-card-background,var(--card-background-color,#fff))" stroke-width="4" opacity=".8"/>
        <path d="${line}" stroke="currentColor" stroke-width="2"/>
        <circle cx="${lastX}" cy="${lastY}" r="3" fill="currentColor" stroke="var(--ha-card-background,#fff)"/>
      </g>`,
    };
  }

  _selectedDevice() {
    const entries = Object.entries(this.data?.devices || {});
    return entries.find(([id, device]) =>
      id === this.config.device_id ||
      device.name === this.config.device ||
      device.target_entity === this.config.target_entity
    ) || entries[0];
  }

  async _prepareData() {
    const selected = this._selectedDevice();
    const firstHour = this.data?.hours?.[0]?.start;
    if (!selected || !firstHour) {
      this._history = {};
      return;
    }
    const targetEntity = selected[1].feedback_entity || selected[1].target_entity;
    this._historyEntity = targetEntity;
    try {
      this._history = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: new Date(firstHour).toISOString(),
        end_time: new Date().toISOString(),
        entity_ids: [...new Set([targetEntity, this.config.energy_entity || this._meterId(selected[1])].filter(Boolean))],
        significant_changes_only: false,
        minimal_response: true,
        no_attributes: true,
      });
    } catch (_err) {
      this._history = {};
    }
  }

  _actualActivity(hour, device) {
    const start = new Date(hour.start).getTime();
    const end = Math.min(start + 3600000, Date.now());
    if (start >= Date.now()) return null;
    const events = this._history?.[this._historyEntity] || [];
    let state = null;
    let cursor = start;
    let activeMs = 0;
    let known = false;
    const segments = [];
    for (const event of events) {
      const stamp = Number(event.lu ?? event.lc) * 1000 || Date.parse(event.last_changed || "");
      const eventState = event.s ?? event.state;
      if (!Number.isFinite(stamp)) continue;
      if (stamp <= start) {
        state = eventState;
        continue;
      }
      if (stamp >= end) break;
      const active = this._historyStateActive(state, device);
      if (active !== null && stamp > cursor) known = true;
      if (active) {
        activeMs += stamp - cursor;
        segments.push([cursor, stamp]);
      }
      cursor = stamp;
      state = eventState;
    }
    const active = this._historyStateActive(state, device);
    if (active !== null && end > cursor) known = true;
    if (active) {
      activeMs += Math.max(0, end - cursor);
      segments.push([cursor, end]);
    }
    return !known ? null : { active: activeMs > 0, minutes: activeMs / 60000, segments };
  }

  _historyStateActive(state, device) {
    if (state !== "on" && state !== "off") return null;
    return !device.feedback_entity && device.inverted ? state === "off" : state === "on";
  }

  _render(preserveScroll = false) {
    if (!this.data) return;
    const previousScrollLeft = this.shadowRoot.querySelector(".scroll")?.scrollLeft ?? null;
    const selected = this._selectedDevice();
    if (!selected) {
      this.shadowRoot.innerHTML = `<ha-card><div class="error">Ühtegi juhitavat seadet ei ole seadistatud.</div></ha-card>`;
      return;
    }
    const [, device] = selected;
    const now = Date.now();
    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: this._hass?.config?.time_zone,
    }).format(now);
    const limitsByDay = new Map();
    for (const slot of device.plan?.hours || []) {
      const price = slot.effective_eur_mwh;
      if (!slot.active || !Number.isFinite(price)) continue;
      const day = slot.start.slice(0, 10);
      limitsByDay.set(day, Math.max(limitsByDay.get(day) ?? -Infinity, price));
    }
    const planLimit = limitsByDay.get(today);
    const formatPrice = new Intl.NumberFormat("et-EE", { maximumFractionDigits: 2 });
    const displayPrice = (value) => Number.isFinite(value) ? formatPrice.format(value) : "–";
    const priceUnit = "€/MWh";
    const marketPrice = this.data.current_market_eur_mwh;
    const count = Math.max(1, Math.min(48, Number(this.config.hours) || 48));
    const hours = (this.data.hours || []).slice(0, count);
    const values = hours.flatMap((hour) => {
      const slotValues = this._overlappingSlots(device, hour)
        .map((slot) => Number(slot.effective_eur_mwh))
        .filter(Number.isFinite);
      return [hour.import_eur_mwh, ...slotValues];
    });
    const rangesByDay = new Map();
    hours.forEach((hour, index) => {
      const day = hour.start.slice(0, 10);
      if (!rangesByDay.has(day)) rangesByDay.set(day, { first: index, last: index });
      else rangesByDay.get(day).last = index;
    });
    for (const day of rangesByDay.keys()) {
      if (limitsByDay.has(day)) values.push(limitsByDay.get(day));
    }
    const minimum = Math.min(0, ...values);
    const maximum = Math.max(1, ...values);
    const width = Math.max(440, hours.length * 17);
    const chartHeight = 280;
    const left = 32, right = 8, top = 32, bottom = 8;
    const plotWidth = width - left - right;
    const plotHeight = chartHeight - top - bottom;
    const step = plotWidth / Math.max(1, hours.length);
    const power = this._powerChart(this.data.hours || [], device, now, left, step, top, plotHeight, hours.length);
    const y = (value) => top + (maximum - value) / (maximum - minimum || 1) * plotHeight;
    const baseline = y(0);
    const limitLines = [...rangesByDay].map(([day, range]) => {
      if (!limitsByDay.has(day)) return "";
      const limit = limitsByDay.get(day);
      const x1 = left + range.first * step;
      const x2 = left + (range.last + 1) * step;
      const lineY = y(limit);
      const label = displayPrice(limit);
      const [year, month, date] = day.split("-");
      const dayLabel = `${date}.${month}.${year}`;
      const tooltip = `${dayLabel} · Tööplaani kõrgeim efektiivhind ${label} ${priceUnit}`;
      const priceLabel = x2 - x1 >= 54
        ? `<text class="plan-limit-label" x="${x2 - 5}" y="${lineY - 5}" text-anchor="end">${label}</text>`
        : "";
      return `<g><title>${tooltip}</title><line class="plan-limit-line" data-day="${day}" x1="${x1}" x2="${x2}" y1="${lineY}" y2="${lineY}" stroke="var(--error-color,#e53935)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round"/>${priceLabel}</g>`;
    }).join("");
    const powerTargets = [];
    const bars = hours.map((hour, index) => {
      const start = new Date(hour.start).getTime();
      const end = new Date(hour.end || start + 3600000).getTime();
      const historical = end <= now;
      const actual = start < now ? this._actualActivity(hour, device) : null;
      const planSlots = this._overlappingSlots(device, hour);
      const barWidth = Math.max(3, step * .86);
      const x = left + index * step + (step - barWidth) / 2;
      const valueY = y(hour.import_eur_mwh);
      const rectY = Math.min(valueY, baseline);
      const rectHeight = Math.max(1, Math.abs(baseline - valueY));
      const current = start <= now && now < end;
      const plannedRanges = this._plannedRanges(device, hour);
      const status = historical
        ? (!actual ? "Olek teadmata" : actual.active ? `Tegelikult ON (${actual.minutes.toFixed(0)} min)` : "Tegelikult OFF")
        : (plannedRanges ? `Planeeritud ON ${plannedRanges}` : "Planeeritud OFF");
      const tooltip = `${new Date(hour.start).toLocaleString()}\n${status}\nOstuhind ${hour.import_eur_mwh.toFixed(1)} €/MWh\nEfektiivhind ${this._effectiveForHour(device, hour).toFixed(1)} €/MWh\nPV ${(hour.pv_wh / 1000).toFixed(2)} kWh`;
      const detail = power?.details[index];
      if (detail) {
        powerTargets.push(`<rect class="power-hour" x="${left + index * step}" y="${top}" width="${step}" height="${plotHeight}" data-detail="${detail}"><title>${this._escape(tooltip)}\n${detail}</title></rect>`);
      }
      const segmentRect = (segmentStart, segmentEnd, fill) => {
        const clippedStart = Math.max(start, segmentStart);
        const clippedEnd = Math.min(end, segmentEnd);
        if (clippedEnd <= clippedStart) return "";
        const segmentX = x + (clippedStart - start) / (end - start) * barWidth;
        const segmentWidth = Math.max(.6, (clippedEnd - clippedStart) / (end - start) * barWidth);
        return `<rect x="${segmentX}" y="${rectY}" width="${segmentWidth}" height="${rectHeight}" fill="${fill}"/>`;
      };
      const actualSegments = (actual?.segments || []).map(([from, to]) =>
        segmentRect(from, to, "#157347")
      ).join("");
      const plannedSegments = planSlots.map((slot) => {
        const slotStart = Math.max(now, new Date(slot.start).getTime());
        const slotEnd = new Date(slot.end || slotStart + 3600000).getTime();
        return segmentRect(slotStart, slotEnd, slot.active ? "#25a244" : "#f59e0b");
      }).join("");
      const markerX = left + index * step + step / 2;
      const marker = current
        ? `<path class="current-marker" d="M ${markerX - 6} ${top + 2} H ${markerX + 6} L ${markerX} ${top + 12} Z"><title>Praegune tund</title></path>`
        : "";
      return `<g><title>${this._escape(tooltip)}</title><rect x="${x}" y="${rectY}" width="${barWidth}" height="${rectHeight}" rx="2" fill="${start < now ? (actual ? "#9e9e9e" : "var(--divider-color,#ddd)") : "#f59e0b"}"/>${actualSegments}${plannedSegments}</g>${marker}`;
    }).join("");
    const points = hours.flatMap((hour, index) => {
      const hourStart = new Date(hour.start).getTime();
      const hourEnd = new Date(hour.end || hourStart + 3600000).getTime();
      const slots = this._overlappingSlots(device, hour);
      if (!slots.length) {
        return [`${left + index * step + step / 2},${y(hour.import_eur_mwh)}`];
      }
      return slots.map((slot) => {
        const slotStart = new Date(slot.start).getTime();
        const slotEnd = new Date(slot.end || slotStart + 3600000).getTime();
        const midpoint = (slotStart + slotEnd) / 2;
        const x = left + index * step + (midpoint - hourStart) / (hourEnd - hourStart) * step;
        return `${x},${y(Number(slot.effective_eur_mwh))}`;
      });
    }).join(" ");
    const grid = [0, .25, .5, .75, 1].map((ratio) => {
      const lineY = top + ratio * plotHeight;
      return `<line x1="${left}" y1="${lineY}" x2="${width - right}" y2="${lineY}" stroke="var(--divider-color,#ddd)" stroke-dasharray="3 3"/>`;
    }).join("");
    const yAxisLabels = [0, .25, .5, .75, 1].map((ratio) => {
      const value = maximum - ratio * (maximum - minimum);
      const lineY = top + ratio * plotHeight;
      return `<span style="top:${lineY}px">${value.toFixed(0)}</span>`;
    }).join("");
    const labels = hours.map((hour, index) => {
      const stamp = new Date(hour.start);
      const hourLabel = this._formatHour(stamp);
      const x = left + index * step + step / 2;
      const valueY = y(hour.import_eur_mwh);
      const barBottom = Math.max(valueY, baseline);
      const labelY = barBottom - 10;
      const labelOnBar = Math.abs(baseline - valueY) >= 18;
      return `<text class="hour-label ${labelOnBar ? "on-bar" : "off-bar"}" x="${x}" y="${labelY}" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 ${x} ${labelY})">${hourLabel}</text>`;
    }).join("");
    const stateText = device.state.observed_active === true ? "praegu sees" : device.state.observed_active === false ? "praegu väljas" : "tegelik olek teadmata";
    const status = this._meterId(device)
      ? `${this.config.display_power_entity ? "" : this._escape(device.name) + " · "}<span class="relay-permission">${this._relayPermission(device)}</span> · <span class="meter-value" role="button" tabindex="0" title="Ava võimsuse ajalugu"><ha-icon style="--mdc-icon-size:15px;color:var(--power-color)" icon="mdi:flash"></ha-icon><span class="reading">${this._escape(this._displayPower())}</span></span>`
      : `${this._escape(device.name)} · ${stateText}`;
    this.shadowRoot.innerHTML = `<style>
      :host{display:block}ha-card{padding:var(--ha-space-4,16px);overflow:hidden}.head{display:grid;grid-template-columns:minmax(0,1fr) max-content;align-items:start;gap:var(--ha-space-3,12px)}.card-title{color:var(--ha-card-header-color,var(--primary-text-color));font-family:var(--ha-card-header-font-family,inherit);font-size:var(--ha-card-header-font-size,var(--ha-font-size-2xl,24px));font-weight:var(--ha-font-weight-normal,400);letter-spacing:-.012em;line-height:1.25;margin:0 0 4px}.sub{color:var(--secondary-text-color);font-size:var(--ha-font-size-m,14px)}.prices{display:flex;flex-wrap:wrap;column-gap:12px;row-gap:2px;margin-top:4px;font-size:13px;line-height:1.4;font-variant-numeric:tabular-nums}.prices b{color:var(--primary-text-color);white-space:nowrap}.prices .limit{color:var(--error-color,#e53935);text-decoration:underline dotted;text-underline-offset:3px}.chart-wrap{position:relative;margin:var(--ha-space-3,12px) 0 0 -8px;width:calc(100% + 8px)}.scroll{overflow-x:auto;padding-bottom:var(--ha-space-1,4px)}svg{display:block;height:auto;max-width:none}svg text{font-family:var(--ha-font-family-body,inherit);font-size:var(--ha-font-size-s,12px);fill:var(--secondary-text-color)}svg .plan-limit-label{fill:var(--error-color,#e53935);font-weight:600;paint-order:stroke;stroke:var(--ha-card-background,var(--card-background-color,#fff));stroke-width:3px;stroke-linejoin:round}svg .hour-label{font-size:12px;font-weight:var(--ha-font-weight-medium,500);fill:#fff}svg .hour-label.off-bar{fill:#000}.current-marker{fill:var(--error-color,#e53935)}.y-axis{position:absolute;z-index:2;left:0;top:0;width:28px;height:${chartHeight}px;pointer-events:none;background:var(--ha-card-background,var(--card-background-color,#fff))}.y-axis span{position:absolute;right:2px;transform:translateY(-50%);font-size:11px;font-weight:var(--ha-font-weight-medium,500);color:var(--secondary-text-color)}.legend{display:flex;gap:4px 10px;flex-wrap:wrap;font-size:12px;margin-top:8px;color:var(--secondary-text-color)}.key{display:inline-flex;gap:var(--ha-space-1,4px);align-items:center}.swatch{width:8px;height:8px;border-radius:var(--ha-border-radius-sm,4px)}.line{width:14px;border-top:2px solid #2196f3}.badge{font-size:var(--ha-font-size-s,12px);padding:var(--ha-space-1,4px) var(--ha-space-2,8px);border-radius:var(--ha-border-radius-pill,999px);background:var(--warning-color,#f5a623);color:#111}.badge.live{background:var(--success-color,#43a047);color:white}.badges{display:flex;flex-direction:column;align-items:flex-end;gap:var(--ha-space-1,4px)}.badge.winter{background:var(--info-color,#039be5);color:#fff}.error{padding:var(--ha-space-4,16px);color:var(--error-color,#db4437)}
      :host{--power-color:var(--purple-color,#9575cd)}
      .power-trace,.power-key{color:var(--power-color)}
      .meter-value{cursor:pointer;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--primary-text-color)}
      .chart-wrap{display:flex}
      .scroll{flex:1;min-width:0}
      .power-axis{position:relative;flex:0 0 30px;color:var(--power-color);font-size:11px}
      .power-axis span{position:absolute;left:4px;transform:translateY(-50%)}
      .power-hour{fill:transparent;cursor:pointer}
      .power-hour:hover,.power-hour.selected{fill:currentColor;fill-opacity:.13}
      .power-key .line{border-color:currentColor}
      .power-detail:empty{display:none}.power-detail{flex-basis:100%;display:flex;flex-wrap:wrap;gap:4px 14px}.power-detail span:first-child{flex-basis:100%;font-weight:600}.power-detail{font-variant-numeric:tabular-nums;color:var(--primary-text-color)}
    </style><ha-card>
      <div class="head"><div><h1 class="card-title">${this._escape(this.config.title)}</h1><div class="sub" title="${this._escape(device.state.reason)}">${status}</div></div><div class="badges">${this._winterBadge()}<span class="badge ${this.data.shadow_mode ? "" : "live"}">${this.data.shadow_mode ? "VARIREŽIIM" : "AKTIIVNE"}</span></div></div>
      <div class="prices sub" aria-label="Hinnad ja tänane tarbimine">
        <span title="Praeguse hinnaintervalli börsihind võrgutasude ja maksudeta">Börs <b class="market-value">${displayPrice(marketPrice)}</b> ${priceUnit}</span>
        <span title="Tänases kehtivas plaanis aktiivse ajavahemiku kõrgeim efektiivhind">Täna max <b class="limit">${displayPrice(planLimit)}</b> ${priceUnit}</span>
        ${power?.summary ? `<span title="Tänane tarbimine ja hinnanguline kulu tundide keskmiste ostuhindade järgi"><b>${power.summary}</b></span>` : ""}
      </div>
      ${this.data.error ? `<div class="error">${this._escape(this.data.error)}</div>` : ""}
      <div class="chart-wrap"><div class="y-axis" aria-label="Hind €/MWh${power ? ", võimsus kW" : ""}">${yAxisLabels}</div><div class="scroll"><svg style="width:${width}px" viewBox="0 0 ${width} ${chartHeight}" role="img" aria-label="Elektrihinna ja seadme tööplaani graafik">${grid}<line x1="${left}" y1="${baseline}" x2="${width - right}" y2="${baseline}" stroke="var(--primary-text-color)"/>${bars}<polyline points="${points}" fill="none" stroke="#2196f3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>${limitLines}${power?.svg || ""}${labels}<g class="power-targets">${powerTargets.join("")}</g></svg></div>${power?.axis || ""}</div>
      <div class="legend"><span class="key"><i class="swatch" style="background:#157347"></i>Töötas</span><span class="key" title="möödunud OFF"><i class="swatch" style="background:#9e9e9e"></i>Seisis</span><span class="key"><i class="swatch" style="background:#25a244"></i>Plaan sees</span><span class="key"><i class="swatch" style="background:#f59e0b"></i>Plaan väljas</span><span class="key" title="Efektiivhind koos päikeseenergia mõjuga"><i class="line"></i>Efektiivhind</span>${power ? `<span class="key power-key" title="15 minuti keskmine võimsus (kW)"><i class="line"></i>${this.config.energy_entity ? "Tarbimine" : "Võimsus (kW)"}</span><span class="power-detail"></span>` : ""}</div>
    </ha-card>`;
    const meter = this.shadowRoot.querySelector(".meter-value");
    if (meter) {
      meter.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          meter.click();
        }
      });
      meter.addEventListener("click", () => this.dispatchEvent(new CustomEvent("hass-more-info", {
        bubbles: true, composed: true, detail: { entityId: this._meterId(device) },
      })));
    }
    if (power) {
      const trace = this.shadowRoot.querySelector(".power-targets");
      const detail = this.shadowRoot.querySelector(".power-detail");
      const show = event => {
        trace.querySelector(".selected")?.classList.remove("selected");
        const target = event.target.closest(".power-hour");
        target?.classList.add("selected");
        detail.replaceChildren(...(target?.dataset.detail?.split("\n") || []).map(text => {
          const item = document.createElement("span");
          item.textContent = text;
          return item;
        }));
      };
      trace.addEventListener("click", show);
      trace.addEventListener("pointerover", show);
      trace.addEventListener("pointerleave", event => {
        if (event.pointerType === "mouse") show(event);
      });
    }
    const currentHourKey = Math.floor(now / 3600000);
    requestAnimationFrame(() => {
      const scroll = this.shadowRoot.querySelector(".scroll");
      const currentIndex = hours.findIndex((hour) => {
        const start = new Date(hour.start).getTime();
        return start <= now && now < start + 3600000;
      });
      if (scroll && preserveScroll && previousScrollLeft !== null) {
        scroll.scrollLeft = previousScrollLeft;
      } else if (scroll && !this._restoreManualScroll(scroll, previousScrollLeft) && currentIndex >= 0) {
        const currentX = left + currentIndex * step + step / 2;
        scroll.scrollLeft = Math.max(0, currentX - scroll.clientWidth / 2);
      }
      this._centeredHourKey = currentHourKey;
    });
    this._scheduleHourCenter();
  }
}

customElements.define("smart-energy-price-plan-card", SmartEnergyPricePlanCard);
window.customCards.push({
  type: "smart-energy-price-plan-card",
  name: "Smart Energy Price & Device Plan",
  description: "Price bars colored by planned device activity",
  preview: true,
});

class SmartEnergyHeatingCurveCard extends SmartEnergySchedulerCard {
  setConfig(config) {
    super.setConfig({ title: "Soojuspumba küttekõver", ...config });
  }

  _selectedDevice() {
    const entries = Object.entries(this.data?.devices || {});
    return entries.find(([id, device]) =>
      id === this.config.device_id ||
      device.name === this.config.device ||
      device.target_entity === this.config.target_entity
    ) || entries[0];
  }

  _curveHours(temperature, settings) {
    const calculated = Number(settings.base_hours) +
      (Number(settings.reference_temperature) - temperature) * Number(settings.hours_per_degree);
    return Math.max(Number(settings.min_hours), Math.min(Number(settings.max_hours), Math.round(calculated)));
  }

  async _saveSettings(deviceId) {
    const payload = { device_id: deviceId, entry_id: this.data.entry_id };
    this.shadowRoot.querySelectorAll("[data-setting]").forEach((input) => {
      const enable = this.shadowRoot.querySelector(`[data-enable="${input.dataset.setting}"]`);
      if (enable) {
        payload[`${input.dataset.setting.replace("_eur_mwh", "")}_enabled`] = enable.checked;
        if (!enable.checked) return;
      }
      payload[input.dataset.setting] = input.localName === "ha-switch" ? input.checked : Number(input.value);
    });
    this.shadowRoot.querySelectorAll("[data-choice-setting]").forEach((choice) => {
      payload[choice.dataset.choiceSetting] = Number(choice.dataset.value);
    });
    const status = this.shadowRoot.querySelector(".save-status");
    if (payload.min_hours > payload.max_hours) {
      status.textContent = "Miinimum ei tohi olla maksimumist suurem.";
      status.classList.add("error");
      return;
    }
    if (payload.always_on_below_enabled && payload.always_off_above_enabled &&
        payload.always_on_below_eur_mwh >= payload.always_off_above_eur_mwh) {
      status.textContent = "Alati-ON hinnapiir peab olema madalam kui alati-OFF hinnapiir.";
      status.classList.add("error");
      return;
    }
    status.textContent = "Salvestan…";
    status.classList.remove("error");
    try {
      await this._hass.callService("smart_energy_scheduler", "update_device_settings", payload);
      status.textContent = "Salvestatud. Uus plaan arvutatakse…";
    } catch (err) {
      status.textContent = `Salvestamine ebaõnnestus: ${err.message || err}`;
      status.classList.add("error");
    }
  }

  _render() {
    if (!this.data) return;
    const selected = this._selectedDevice();
    if (!selected) {
      this.shadowRoot.innerHTML = `<ha-card><div class="error">Ühtegi juhitavat seadet ei ole seadistatud.</div></ha-card>`;
      return;
    }
    const [deviceId, device] = selected;
    const settings = device.settings || {};
    const plan = device.plan || {};
    const temperatures = plan.apparent_temperatures || {};
    const required = plan.required_hours || {};
    const width = 680, height = 310, left = 52, right = 18, top = 28, bottom = 52;
    const minimumTemperature = Number(this.config.min_temperature ?? -25);
    const maximumTemperature = Number(this.config.max_temperature ?? 25);
    const maximumHours = 25;
    const x = (temperature) => left +
      (temperature - minimumTemperature) / (maximumTemperature - minimumTemperature) *
      (width - left - right);
    const y = (hours) => top + (maximumHours - hours) / maximumHours * (height - top - bottom);
    const curve = [];
    for (let temperature = minimumTemperature; temperature <= maximumTemperature; temperature += .5) {
      curve.push(`${x(temperature)},${y(this._curveHours(temperature, settings))}`);
    }
    const horizontalGrid = [0, 6, 12, 18, 24].map((hours) =>
      `<line x1="${left}" y1="${y(hours)}" x2="${width - right}" y2="${y(hours)}" stroke="var(--divider-color,#ddd)" stroke-dasharray="3 3"/><text class="axis-label" x="${left - 8}" y="${y(hours) + 5}" text-anchor="end">${hours} h</text>`
    ).join("");
    const verticalGrid = [-20, -10, 0, 10, 20].filter((value) =>
      value >= minimumTemperature && value <= maximumTemperature
    ).map((temperature) =>
      `<line x1="${x(temperature)}" y1="${top}" x2="${x(temperature)}" y2="${height - bottom}" stroke="var(--divider-color,#ddd)" stroke-dasharray="3 3"/><text class="axis-label" x="${x(temperature)}" y="${height - bottom + 25}" text-anchor="middle">${temperature} °C</text>`
    ).join("");
    const forecastPoints = Object.entries(temperatures).map(([day, temperature], index) => {
      const hours = required[day] ?? this._curveHours(Number(temperature), settings);
      const color = index === 0 ? "#ef6c00" : "#7b1fa2";
      const pointX = x(Number(temperature));
      const pointY = y(Number(hours));
      const labelOnLeft = pointX > width - 210;
      const labelX = pointX + (labelOnLeft ? -12 : 12);
      const labelY = Math.max(top + 14, Math.min(height - bottom - 8,
        pointY + (index % 2 === 0 ? -13 : 23)));
      return `<g><circle cx="${pointX}" cy="${pointY}" r="7" fill="${color}" stroke="var(--card-background-color,#fff)" stroke-width="2"><title>${this._escape(day)}: ${Number(temperature).toFixed(1)} °C → ${hours} h</title></circle><text x="${labelX}" y="${labelY}" text-anchor="${labelOnLeft ? "end" : "start"}" class="point-label">${this._escape(day)} · ${Number(temperature).toFixed(1)}° · ${hours}h</text></g>`;
    }).join("");
    const fields = [
      ["base_hours", "Baastunnid", 0, 25, 1, "h"],
      ["reference_temperature", "Referentstemperatuur", -30, 30, .5, "°C"],
      ["hours_per_degree", "Mõju kraadi kohta", 0, 5, .1, "h/°C"],
      ["min_hours", "Miinimum", 0, 25, 1, "h"],
      ["max_hours", "Maksimum", 0, 25, 1, "h"],
      ["weather_lookahead_hours", "Keskmistamise aken", 1, 48, 1, "h"],
      ["preheat_hours", "Prognoosiakna nihe tulevikku", 0, 24, 1, "h"],
    ].map(([key, label, min, max, step, unit]) => {
      const value = Number(settings[key] ?? 0);
      return `<label class="slider"><span><b>${label}</b><output data-value="${key}">${value} ${unit}</output></span><ha-slider data-setting="${key}" data-value="${value}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${value}" with-tooltip></ha-slider></label>`;
    }).join("");
    const planningStep = Number(settings.planning_step_minutes) === 15 ? 15 : 60;
    const planningStepChoice = `<div class="step-choice" data-choice-setting="planning_step_minutes" data-value="${planningStep}"><span>Planeerimise samm</span><div class="step-buttons"><ha-button data-planning-step="15" variant="${planningStep === 15 ? "brand" : "neutral"}" appearance="${planningStep === 15 ? "filled" : "outlined"}">15 min</ha-button><ha-button data-planning-step="60" variant="${planningStep === 60 ? "brand" : "neutral"}" appearance="${planningStep === 60 ? "filled" : "outlined"}">60 min</ha-button></div></div>`;
    const priceFields = [
      ["always_on_below_eur_mwh", "Alati sees hinnaga kuni", 0, 1000, 5, "€/MWh", 0],
      ["always_off_above_eur_mwh", "Alati väljas hinnaga alates", 0, 1000, 5, "€/MWh", 500],
    ].map(([key, label, min, max, step, unit, fallback]) => {
      const enabled = settings[key] !== null && settings[key] !== undefined;
      const value = enabled ? Number(settings[key]) : fallback;
      return `<label class="slider optional-price"><span><b>${label}</b><span class="price-value"><ha-switch data-enable="${key}" ${enabled ? "checked" : ""}></ha-switch><output data-value="${key}">${value} ${unit}</output></span></span><ha-slider data-setting="${key}" data-value="${value}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${value}" ${enabled ? "" : "disabled"} with-tooltip></ha-slider></label>`;
    }).join("");
    const realFeelMode = `<ha-switch class="check" data-setting="legacy_wind_chill" ${settings.legacy_wind_chill !== false ? "checked" : ""}>Kasuta varasema YAML-i tuulekülma arvutust</ha-switch>`;
    const summary = Object.entries(temperatures).map(([day, temperature]) =>
      `${day}: ${Number(temperature).toFixed(1)} °C → ${required[day] ?? "–"} h`
    ).join(" · ");
    this.shadowRoot.innerHTML = `<style>
      :host{display:block;min-width:0}ha-card{padding:var(--ha-space-4,16px);overflow:hidden}.head{display:flex;justify-content:space-between;gap:var(--ha-space-3,12px);align-items:flex-start}.card-title{color:var(--ha-card-header-color,var(--primary-text-color));font-family:var(--ha-card-header-font-family,inherit);font-size:var(--ha-card-header-font-size,var(--ha-font-size-2xl,24px));font-weight:var(--ha-font-weight-normal,400);letter-spacing:-.012em;line-height:var(--ha-line-height-expanded,1.5);margin:0 0 var(--ha-space-1,4px)}.sub,.note,.save-status{font-size:var(--ha-font-size-m,14px);color:var(--secondary-text-color)}.chart{overflow:hidden;margin-top:var(--ha-space-3,12px);width:100%;min-width:0}svg{display:block;width:100%;max-width:100%;min-width:0;height:auto}svg text{font-family:var(--ha-font-family-body,inherit);font-size:12px;fill:var(--secondary-text-color)}svg .axis-label{font-size:16px;font-weight:var(--ha-font-weight-normal,400);fill:var(--primary-text-color)}svg .point-label{font-size:14px;font-weight:var(--ha-font-weight-medium,500);fill:var(--primary-text-color)}.curve-legend{display:flex;flex-wrap:wrap;gap:var(--ha-space-2,8px) var(--ha-space-4,16px);font-size:var(--ha-font-size-s,12px);color:var(--secondary-text-color);margin:-4px 0 var(--ha-space-2,8px)}.curve-legend span{display:flex;align-items:center;gap:var(--ha-space-2,8px)}.curve-legend i{display:inline-block;width:24px;height:0;border-top:3px solid #2196f3}.curve-legend .saved-line{border-top-color:var(--secondary-text-color,#777);border-top-style:dashed}.settings{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--ha-space-4,16px);margin-top:var(--ha-space-4,16px)}.slider,.step-choice{display:block;min-width:0}.slider>span{display:flex;justify-content:space-between;align-items:baseline;gap:var(--ha-space-2,8px);font-size:var(--ha-font-size-s,12px);color:var(--secondary-text-color);margin-bottom:var(--ha-space-1,4px)}.slider b{font-weight:var(--ha-font-weight-normal,400)}.slider output{color:var(--primary-text-color);white-space:nowrap}.slider ha-slider{display:block;width:100%;min-width:0}.step-choice>span{display:block;font-size:var(--ha-font-size-s,12px);color:var(--secondary-text-color);margin-bottom:var(--ha-space-2,8px)}.step-buttons{display:flex;gap:var(--ha-space-2,8px)}.step-buttons ha-button{flex:1}.price-value{display:flex;align-items:center;gap:var(--ha-space-2,8px)}.price-value ha-switch{transform:scale(.85)}.settings .check{grid-column:1/-1;color:var(--primary-text-color);font-size:var(--ha-font-size-m,14px)}.actions{display:flex;align-items:center;gap:var(--ha-space-3,12px);margin-top:var(--ha-space-4,16px)}.save-status.error,.error{color:var(--error-color,#db4437)}.formula{font-family:var(--ha-font-family-code,monospace);font-size:var(--ha-font-size-m,14px);color:var(--secondary-text-color);margin-top:var(--ha-space-2,8px)}.badge{font-size:var(--ha-font-size-s,12px);padding:var(--ha-space-1,4px) var(--ha-space-2,8px);border-radius:var(--ha-border-radius-pill,999px);background:var(--warning-color,#f5a623);color:#111}.badge.live{background:var(--success-color,#43a047);color:#fff}@media(max-width:600px){ha-card{padding:var(--ha-space-3,12px)}.settings{grid-template-columns:minmax(0,1fr)}.head{gap:var(--ha-space-2,8px)}}
    </style><ha-card>
      <div class="head"><div><h1 class="card-title">${this._escape(this.config.title)}</h1><div class="sub">${this._escape(device.name)} · ${this._escape(summary || "prognoos puudub")}</div><div class="formula">tunnid = ${Number(settings.base_hours)} + (${Number(settings.reference_temperature)} − temperatuur) × ${Number(settings.hours_per_degree)}</div></div><span class="badge ${this.data.shadow_mode ? "" : "live"}">${this.data.shadow_mode ? "VARIREŽIIM" : "AKTIIVNE"}</span></div>
      <div class="chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Küttekõver: töötunnid sõltuvalt näivast välistemperatuurist">${horizontalGrid}${verticalGrid}<polyline class="saved-curve" points="${curve.join(" ")}" fill="none" stroke="var(--secondary-text-color,#777)" stroke-width="3" stroke-dasharray="8 7" stroke-linejoin="round"/><polyline class="preview-curve" points="${curve.join(" ")}" fill="none" stroke="#2196f3" stroke-width="4" stroke-linejoin="round"/>${forecastPoints}</svg></div>
      <div class="curve-legend"><span><i class="preview-line"></i>liugurite eelvaade</span><span><i class="saved-line"></i>salvestatud kõver</span></div>
      <div class="note">RealFeel-keskmine: ${Number(settings.weather_lookahead_hours)} h prognoosiaken, algus ${Number(settings.preheat_hours)} h ettepoole. Oranž/lilla punkt näitab prognoosist arvutatud vajadust.</div>
      <div class="settings">${fields}${planningStepChoice}${priceFields}${realFeelMode}</div>
      <div class="note">Planeerimise samm 15 min lubab algusi :00/:15/:30/:45; 60 min lubab ainult täistunde. Minimaalne ON/OFF kestus jääb tundidesse. Hinnapiirid kasutavad seadme efektiivhinda koos tariifide, käibemaksu ja PV prognoosiga. Päeva miinimumtunnid võivad alati-väljas piiri ohutuse huvides ületada.</div>
      <div class="actions"><ha-button class="save" variant="brand" appearance="filled">Rakenda ja arvuta plaan uuesti</ha-button><span class="save-status"></span></div>
    </ha-card>`;
    const legacySwitch = this.shadowRoot.querySelector("ha-switch[data-setting]");
    if (legacySwitch) legacySwitch.checked = settings.legacy_wind_chill !== false;
    this.shadowRoot.querySelector("ha-button.save").addEventListener("click", () =>
      this._saveSettings(deviceId)
    );
    this.shadowRoot.querySelectorAll("ha-slider[data-setting]").forEach((input) => {
      input.min = Number(input.getAttribute("min"));
      input.max = Number(input.getAttribute("max"));
      input.step = Number(input.getAttribute("step"));
      input.value = Number(input.dataset.value);
      input.addEventListener("input", () => {
        const output = this.shadowRoot.querySelector(`output[data-value="${input.dataset.setting}"]`);
        if (output) output.textContent = `${input.value} ${input.dataset.unit}`;
        if (["base_hours", "reference_temperature", "hours_per_degree", "min_hours", "max_hours"].includes(input.dataset.setting)) {
          const previewSettings = { ...settings };
          ["base_hours", "reference_temperature", "hours_per_degree", "min_hours", "max_hours"].forEach((key) => {
            const slider = this.shadowRoot.querySelector(`ha-slider[data-setting="${key}"]`);
            if (slider) previewSettings[key] = Number(slider.value);
          });
          const previewCurve = [];
          for (let temperature = minimumTemperature; temperature <= maximumTemperature; temperature += .5) {
            previewCurve.push(`${x(temperature)},${y(this._curveHours(temperature, previewSettings))}`);
          }
          this.shadowRoot.querySelector(".preview-curve")?.setAttribute("points", previewCurve.join(" "));
        }
      });
    });
    this.shadowRoot.querySelectorAll("ha-button[data-planning-step]").forEach((button) => {
      button.addEventListener("click", () => {
        const choice = button.closest("[data-choice-setting]");
        choice.dataset.value = button.dataset.planningStep;
        choice.querySelectorAll("ha-button[data-planning-step]").forEach((item) => {
          const selected = item.dataset.planningStep === choice.dataset.value;
          item.variant = selected ? "brand" : "neutral";
          item.appearance = selected ? "filled" : "outlined";
        });
      });
    });
    this.shadowRoot.querySelectorAll("ha-switch[data-enable]").forEach((enable) => {
      enable.checked = enable.hasAttribute("checked");
      const slider = this.shadowRoot.querySelector(
        `ha-slider[data-setting="${enable.dataset.enable}"]`
      );
      if (slider) slider.disabled = !enable.checked;
      enable.addEventListener("change", () => {
        if (slider) slider.disabled = !enable.checked;
      });
    });
  }
}

customElements.define("smart-energy-heating-curve-card", SmartEnergyHeatingCurveCard);
window.customCards.push({
  type: "smart-energy-heating-curve-card",
  name: "Smart Energy Heating Curve",
  description: "Editable weather-to-runtime curve with forecast points",
  preview: true,
});
