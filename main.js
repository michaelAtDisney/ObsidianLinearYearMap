"use strict";

const obsidian = require('obsidian');

const VIEW_TYPE_LINEAR_CALENDAR = "linear-calendar-view";

const MONTH_SHORT_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_FULL_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
];

const DEFAULT_SETTINGS = {
    triggerTag: "#linearCal",
    categories: [
        { name: "Work", color: "#4a90e2" },
        { name: "Personal", color: "#2ecc71" },
        { name: "Milestone", color: "#7ed321" },
        { name: "High-Energy", color: "#d0021b" }
    ],
    eventsFolder: "Linear Calendar Events",
    layout: "horizontal"
};

class LinearCalendarView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.currentYear = new Date().getFullYear();
        this.hiddenCategories = new Set();
        this.sometimeCollapsed = false;
        this.layout = plugin?.settings?.layout === "vertical" ? "vertical" : "horizontal";
    }
    getViewType() { return VIEW_TYPE_LINEAR_CALENDAR; }
    getDisplayText() { return `${this.currentYear} Linear Year Map`; }
    getIcon() { return "calendar-days"; }

    async onOpen() {
        this.render();

        // Debounce the refresh to prevent excessive re-renders during editing
        this.debouncedRefresh = obsidian.debounce((file) => {
            const cache = this.app.metadataCache.getFileCache(file);
            // Only refresh if the modified file has the trigger tag
            if (cache && obsidian.getAllTags(cache)?.includes(this.plugin.settings.triggerTag)) {
                this.render();
            }
        }, 1000, true);

        this.registerEvent(this.app.metadataCache.on('changed', (file) => this.debouncedRefresh(file)));
        this.registerEvent(this.app.vault.on('rename', (file) => this.debouncedRefresh(file)));
    }

    async moveView() {
        const workspace = this.app.workspace;
        const savedYear = this.currentYear;
        const savedHidden = this.hiddenCategories;
        const savedSometimeCollapsed = this.sometimeCollapsed;
        const savedLayout = this.layout;
        const isSidebar = this.leaf.getRoot() === workspace.rightSplit || this.leaf.getRoot() === workspace.leftSplit;

        const targetLeaf = isSidebar ? workspace.getLeaf('tab') : (workspace.getRightLeaf(false) || workspace.getLeaf('tab'));
        if (!targetLeaf || targetLeaf === this.leaf) return;

        this.leaf.detach();
        await targetLeaf.setViewState({ type: VIEW_TYPE_LINEAR_CALENDAR, active: true });

        if (targetLeaf.view && targetLeaf.view.getViewType() === VIEW_TYPE_LINEAR_CALENDAR) {
            targetLeaf.view.currentYear = savedYear;
            targetLeaf.view.hiddenCategories = savedHidden;
            targetLeaf.view.sometimeCollapsed = savedSometimeCollapsed;
            targetLeaf.view.layout = savedLayout;
            targetLeaf.view.render();
        }
        workspace.revealLeaf(targetLeaf);
    }

    parseDate(dateInput) {
        if (!dateInput) return null;
        if (dateInput instanceof Date) return new Date(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate());
        const dateStr = String(dateInput).trim();
        const parts = dateStr.split(/[/.-]/);
        if (parts.length === 3) {
            let y, m, d;
            if (parts[2].length === 4) { y = parseInt(parts[2], 10); m = parseInt(parts[0], 10) - 1; d = parseInt(parts[1], 10); }
            else if (parts[0].length === 4) { y = parseInt(parts[0], 10); m = parseInt(parts[1], 10) - 1; d = parseInt(parts[2], 10); }
            if (!isNaN(y) && !isNaN(m) && !isNaN(d)) return new Date(y, m, d);
        }
        let d = new Date(dateInput);
        return isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }

    parseMonthOnly(val) {
        if (val === null || val === undefined) return null;
        const match = String(val).trim().match(/^(\d{4})[-/.](\d{1,2})$/);
        if (!match) return null;
        const year = parseInt(match[1], 10);
        const month = parseInt(match[2], 10) - 1;
        if (isNaN(year) || month < 0 || month > 11) return null;
        return { year, month };
    }

    parseMonthIndex(val) {
        if (val === null || val === undefined) return null;
        const str = String(val).trim().toLowerCase();
        if (!str) return null;
        if (/^\d{1,2}$/.test(str)) {
            const num = parseInt(str, 10);
            if (num >= 1 && num <= 12) return num - 1;
            return null;
        }
        const shortIdx = MONTH_SHORT_NAMES.findIndex(m => m.toLowerCase() === str);
        if (shortIdx !== -1) return shortIdx;
        const fullIdx = MONTH_FULL_NAMES.findIndex(m => m.toLowerCase() === str);
        if (fullIdx !== -1) return fullIdx;
        return null;
    }

    parseSometimeInfo(fm, fallbackCtime) {
        if (!fm) return null;
        const rawSometime = fm.sometime;

        // Explicit false means this is a scheduled dated event
        if (rawSometime === false || String(rawSometime === undefined || rawSometime === null ? "" : rawSometime).trim().toLowerCase() === "false") {
            return null;
        }

        const resolveYear = () => {
            if (fm.year !== undefined && fm.year !== null && /^\d{4}$/.test(String(fm.year).trim())) {
                return parseInt(String(fm.year).trim(), 10);
            }
            const sdMonth = this.parseMonthOnly(fm.start_date);
            if (sdMonth) return sdMonth.year;
            const sd = this.parseDate(fm.start_date);
            if (sd) return sd.getFullYear();
            const ct = this.parseDate(fallbackCtime);
            if (ct) return ct.getFullYear();
            return this.currentYear;
        };

        // 1. Explicit sometime frontmatter field (boolean true, "YYYY-MM", or date)
        if (rawSometime !== undefined && rawSometime !== null && String(rawSometime).trim() !== "") {
            const fromSometimeMonth = this.parseMonthOnly(rawSometime);
            if (fromSometimeMonth) return fromSometimeMonth;

            const lowered = String(rawSometime).trim().toLowerCase();
            if (rawSometime === true || lowered === "true" || lowered === "yes") {
                const fromMonthField = this.parseMonthOnly(fm.month);
                if (fromMonthField) return fromMonthField;

                const monthIdx = this.parseMonthIndex(fm.month);
                if (monthIdx !== null) return { year: resolveYear(), month: monthIdx };

                const fromStartMonth = this.parseMonthOnly(fm.start_date);
                if (fromStartMonth) return fromStartMonth;

                const fromStartDate = this.parseDate(fm.start_date);
                if (fromStartDate) return { year: fromStartDate.getFullYear(), month: fromStartDate.getMonth() };

                const fromCtime = this.parseDate(fallbackCtime);
                if (fromCtime) return { year: fromCtime.getFullYear(), month: fromCtime.getMonth() };

                return { year: this.currentYear, month: 0 };
            }

            // Support sometime set to a month name (e.g. sometime: March) or full date
            const sometimeMonthIdx = this.parseMonthIndex(rawSometime);
            if (sometimeMonthIdx !== null) {
                return { year: resolveYear(), month: sometimeMonthIdx };
            }
            const sometimeDate = this.parseDate(rawSometime);
            if (sometimeDate) {
                return { year: sometimeDate.getFullYear(), month: sometimeDate.getMonth() };
            }
        }

        // 2. Month-only start_date (e.g. start_date: 2026-03)
        const startMonthOnly = this.parseMonthOnly(fm.start_date);
        if (startMonthOnly) return startMonthOnly;

        // 3. No start_date, but month field is specified (e.g. month: 2026-03 or month: March)
        if (!fm.start_date && fm.month !== undefined && fm.month !== null) {
            const fromMonthField = this.parseMonthOnly(fm.month);
            if (fromMonthField) return fromMonthField;
            const monthIdx = this.parseMonthIndex(fm.month);
            if (monthIdx !== null) return { year: resolveYear(), month: monthIdx };
        }

        return null;
    }

    async render() {
        const container = this.containerEl.children[1];
        container.empty();
        container.addClass("linear-cal-view-container");

        const controlBar = container.createDiv({ cls: "cal-controls" });
        controlBar.createEl("button", { text: "←" }).onclick = () => { this.currentYear--; this.render(); };
        controlBar.createEl("span", { text: this.currentYear.toString(), cls: "current-year-display" });
        controlBar.createEl("button", { text: "→" }).onclick = () => { this.currentYear++; this.render(); };

        const todayBtn = controlBar.createEl("button", { text: "📍 Today", cls: "today-btn" });
        todayBtn.onclick = () => {
            this.currentYear = new Date().getFullYear();
            this.render();

            setTimeout(() => {
                const todayCell = container.querySelector('.day-cell.is-today');
                if (todayCell) {
                    todayCell.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
                    todayCell.addClass('pulse-active');
                    setTimeout(() => todayCell.removeClass('pulse-active'), 2000);
                }
            }, 100);
        };
        controlBar.createEl("button", { text: "+ Add Event", cls: "add-event-btn" }).onclick = () =>
            new AddEventModal(this.app, this.plugin, { year: this.currentYear }).open();
        const isVertical = this.layout === "vertical";
        const layoutBtn = controlBar.createEl("button", {
            text: isVertical ? "↔ Horizontal" : "↕ Vertical",
            cls: "layout-toggle-btn",
            title: isVertical ? "Switch to Horizontal Layout" : "Switch to Vertical Layout"
        });
        layoutBtn.onclick = async () => {
            this.layout = isVertical ? "horizontal" : "vertical";
            this.render();
            if (this.plugin?.settings) {
                this.plugin.settings.layout = this.layout;
                if (typeof this.plugin.saveData === "function") {
                    await this.plugin.saveData(this.plugin.settings);
                }
            }
        };
        controlBar.createEl("button", { text: "⇋ View", title: "Toggle View" }).onclick = () => this.moveView();

        const calendarGrid = container.createDiv({
            cls: `linear-grid ${isVertical ? 'is-vertical' : 'is-horizontal'}`
        });
        const dayLabels = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
        const months = MONTH_SHORT_NAMES;
        const TOTAL_COLS = 38;
        const now = new Date();
        const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());

        // Build category color map and legend (shared across both layouts)
        const legend = container.createDiv({ cls: "cal-legend" });
        const colorMap = {};
        this.plugin.settings.categories.forEach(c => {
            const itm = legend.createDiv({ cls: `legend-item ${this.hiddenCategories.has(c.name) ? 'is-hidden' : ''}` });
            itm.createDiv({ cls: "legend-color", attr: { style: `background-color: ${c.color}` } });
            itm.createSpan({ text: c.name });
            itm.onclick = () => {
                if (this.hiddenCategories.has(c.name)) this.hiddenCategories.delete(c.name);
                else this.hiddenCategories.add(c.name);
                this.render();
            };
            colorMap[c.name.toLowerCase()] = c.color;
        });

        // Precompute month boundaries and collect all events (dated and sometime)
        const monthMeta = months.map((name, idx) => ({
            name,
            idx,
            mStart: new Date(this.currentYear, idx, 1),
            mEnd: new Date(this.currentYear, idx + 1, 0)
        }));
        const monthDatedSegments = months.map(() => []);
        const monthSometimeItems = months.map(() => []);

        const triggerTag = this.plugin.settings.triggerTag;
        this.app.vault.getMarkdownFiles().forEach(file => {
            try {
                const cache = this.app.metadataCache.getFileCache(file);
                if (!obsidian.getAllTags(cache)?.includes(triggerTag)) return;
                const fm = cache?.frontmatter;
                const category = String(fm?.category || "").trim();
                const hasExplicitColor = Boolean(fm?.color || colorMap[category.toLowerCase()]);
                const color = fm?.color || colorMap[category.toLowerCase()] || '#888888';

                const isHidden = this.plugin.settings.categories.some(c =>
                    c.name.toLowerCase() === category.toLowerCase() && this.hiddenCategories.has(c.name)
                );
                if (isHidden) return;

                const recur = String(fm?.reoccurrence || fm?.recurrence || "").toLowerCase();
                const sometimeInfo = this.parseSometimeInfo(fm, file.stat.ctime);

                if (sometimeInfo) {
                    const isYearly = recur === "yearly";
                    if (isYearly || sometimeInfo.year === this.currentYear) {
                        monthSometimeItems[sometimeInfo.month].push({
                            file,
                            title: file.basename,
                            category,
                            color,
                            hasExplicitColor,
                            isRecur: isYearly
                        });
                    }
                    return;
                }

                let start = this.parseDate(fm?.start_date) || this.parseDate(file.stat.ctime);
                let end = this.parseDate(fm?.end_date) || start;
                if (!start) return;
                if (end < start) end = start;

                const collectDatedEvent = (s, e, isRecur = false) => {
                    monthMeta.forEach(({ idx: mIdx, mStart, mEnd }) => {
                        const oStart = new Date(Math.max(s.getTime(), mStart.getTime()));
                        const oEnd = new Date(Math.min(e.getTime(), mEnd.getTime()));

                        if (oStart <= oEnd && oStart.getMonth() === mIdx && oStart.getFullYear() === this.currentYear) {
                            const startIndex = mStart.getDay() + (oStart.getDate() - 1);
                            const endIndex = mStart.getDay() + (oEnd.getDate() - 1);
                            const spanDays = (oEnd.getDate() - oStart.getDate()) + 1;
                            monthDatedSegments[mIdx].push({
                                file,
                                title: file.basename,
                                category,
                                color,
                                isRecur,
                                startIndex,
                                endIndex,
                                spanDays
                            });
                        }
                    });
                };

                if (!recur || recur === "false") {
                    collectDatedEvent(start, end, false);
                } else if (recur === "yearly") {
                    let ys = new Date(start);
                    ys.setFullYear(this.currentYear);
                    collectDatedEvent(ys, new Date(ys.getTime() + (end.getTime() - start.getTime())), true);
                }
            } catch (err) {
                console.error("Event collect error:", err);
            }
        });

        monthSometimeItems.forEach(items => items.sort((a, b) => a.title.localeCompare(b.title)));
        monthDatedSegments.forEach(segments => {
            segments.sort((a, b) => {
                if (a.startIndex !== b.startIndex) return a.startIndex - b.startIndex;
                if (b.spanDays !== a.spanDays) return b.spanDays - a.spanDays;
                return a.title.localeCompare(b.title);
            });
        });

        if (isVertical) {
            this.renderVerticalGrid(calendarGrid, {
                dayLabels,
                monthMeta,
                monthDatedSegments,
                monthSometimeItems,
                TOTAL_COLS,
                todayDate
            });
        } else {
            this.renderHorizontalGrid(calendarGrid, {
                dayLabels,
                monthMeta,
                monthDatedSegments,
                monthSometimeItems,
                TOTAL_COLS,
                todayDate
            });
        }
    }

    renderHorizontalGrid(calendarGrid, { dayLabels, monthMeta, monthDatedSegments, monthSometimeItems, TOTAL_COLS, todayDate }) {
        const CELL_WIDTH = 34;
        const GRID_WIDTH = TOTAL_COLS * CELL_WIDTH - 2; // 1290px
        const BAR_INNER_PADDING = 16; // 8px left + 8px right
        const OVERFLOW_GAP = 6;
        const MIN_RIGHT_OVERFLOW_PX = 80;

        const createHeader = (parent, interactive = true) => {
            const row = parent.createDiv({ cls: "day-header-row" });
            row.createDiv({ cls: "month-label", text: "" });
            const cont = row.createDiv({ cls: "days-container" });
            for (let i = 0; i < TOTAL_COLS; i++) {
                const isWeekend = (i % 7 === 0 || i % 7 === 6);
                cont.createDiv({ cls: `day-cell header ${isWeekend ? 'weekend-tint' : ''}`, text: dayLabels[i % 7] });
            }
            const sometimeHeader = row.createDiv({
                cls: `sometime-header ${this.sometimeCollapsed ? 'is-collapsed' : ''}`
            });
            if (interactive) {
                sometimeHeader.setAttribute("role", "button");
                sometimeHeader.setAttribute("tabindex", "0");
                sometimeHeader.setAttribute("aria-label", this.sometimeCollapsed ? "Expand Sometime column" : "Collapse Sometime column");
                sometimeHeader.createSpan({
                    cls: "sometime-header-label",
                    text: this.sometimeCollapsed ? "›" : "Sometime ‹"
                });
                const toggleSometime = () => {
                    this.sometimeCollapsed = !this.sometimeCollapsed;
                    this.render();
                };
                sometimeHeader.onclick = toggleSometime;
                sometimeHeader.onkeydown = (evt) => {
                    if (evt.key === "Enter" || evt.key === " ") {
                        evt.preventDefault();
                        toggleSometime();
                    }
                };
            } else {
                sometimeHeader.addClass("sometime-footer-spacer");
            }
        };

        createHeader(calendarGrid, true);

        const monthContainers = {};
        const occupancy = monthMeta.map(() => Array.from({ length: TOTAL_COLS }, () => []));
        const monthMaxSlot = monthMeta.map(() => -1);

        monthMeta.forEach(({ name: month, idx, mStart, mEnd }) => {
            const row = calendarGrid.createDiv({ cls: "month-row" });
            row.createDiv({ cls: "month-label", text: month });
            const startDayIndex = mStart.getDay();
            const daysContainer = row.createDiv({ cls: "days-container" });

            for (let i = 0; i < TOTAL_COLS; i++) {
                const isWeekend = (i % 7 === 0 || i % 7 === 6);
                const dayNumber = i - startDayIndex + 1;
                const cell = daysContainer.createDiv({ cls: `day-cell ${isWeekend ? 'weekend-tint' : ''}` });
                if (dayNumber > 0 && dayNumber <= mEnd.getDate()) {
                    cell.createSpan({ text: dayNumber.toString(), cls: "day-number" });
                    const checkDate = new Date(this.currentYear, idx, dayNumber);
                    if (checkDate.getTime() === todayDate.getTime()) cell.addClass("is-today");
                } else { cell.addClass("spacer"); }
            }

            const sometimeCell = row.createDiv({
                cls: `sometime-cell ${this.sometimeCollapsed ? 'is-collapsed' : ''}`
            });

            monthContainers[idx] = { container: daysContainer, rowEl: row, sometimeCell };
        });

        // Text measurement helper using live CSS styles with Canvas fallback
        const measureEl = calendarGrid.createSpan({ cls: "event-label-measure" });
        const measureCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
        const measureCtx = measureCanvas ? measureCanvas.getContext("2d") : null;
        const measureTextWidth = (text) => {
            measureEl.setText(text);
            const rectWidth = measureEl.getBoundingClientRect ? measureEl.getBoundingClientRect().width : 0;
            if (rectWidth > 0) return Math.ceil(rectWidth);
            if (measureCtx && typeof window !== "undefined") {
                const style = window.getComputedStyle(measureEl);
                measureCtx.font = `${style.fontWeight || '700'} ${style.fontSize || '11px'} ${style.fontFamily || 'sans-serif'}`;
                return Math.ceil(measureCtx.measureText(text).width);
            }
            return Math.ceil(text.length * 7);
        };

        // Render dated events with smart inside vs. overflow-right title placement
        monthMeta.forEach(({ idx: mIdx }) => {
            const { container: daysContainer } = monthContainers[mIdx];
            const segments = monthDatedSegments[mIdx];

            segments.forEach(seg => {
                const { file, title, color, isRecur, startIndex, endIndex, spanDays } = seg;
                const barLeft = startIndex * CELL_WIDTH;
                const barWidth = spanDays * CELL_WIDTH - 2;
                const barRight = barLeft + barWidth;
                const textWidth = measureTextWidth(title);
                const fitsInside = textWidth <= (barWidth - BAR_INNER_PADDING);

                let placement = "inside";
                let occupiedStart = startIndex;
                let occupiedEnd = endIndex;
                let overflowMaxWidth = 0;

                if (!fitsInside) {
                    const remainingRightPx = GRID_WIDTH - (barRight + OVERFLOW_GAP);
                    const remainingLeftPx = barLeft - OVERFLOW_GAP;

                    if (remainingRightPx >= textWidth || remainingRightPx >= MIN_RIGHT_OVERFLOW_PX || remainingRightPx >= remainingLeftPx) {
                        placement = "right";
                        overflowMaxWidth = Math.max(0, remainingRightPx);
                        const usedTextWidth = Math.min(textWidth, overflowMaxWidth);
                        const totalRightPx = barRight + OVERFLOW_GAP + usedTextWidth + 4;
                        occupiedStart = startIndex;
                        occupiedEnd = Math.min(TOTAL_COLS - 1, Math.floor((totalRightPx - 1) / CELL_WIDTH));
                    } else {
                        placement = "left";
                        overflowMaxWidth = Math.max(0, remainingLeftPx);
                        const usedTextWidth = Math.min(textWidth, overflowMaxWidth);
                        const totalLeftPx = barLeft - OVERFLOW_GAP - usedTextWidth - 4;
                        occupiedStart = Math.max(0, Math.floor(totalLeftPx / CELL_WIDTH));
                        occupiedEnd = endIndex;
                    }
                }

                let slot = 0;
                while (true) {
                    let collision = false;
                    for (let i = occupiedStart; i <= occupiedEnd; i++) {
                        if (occupancy[mIdx][i] && occupancy[mIdx][i].includes(slot)) {
                            collision = true;
                            break;
                        }
                    }
                    if (!collision) break;
                    slot++;
                }

                for (let i = occupiedStart; i <= occupiedEnd; i++) {
                    if (occupancy[mIdx][i]) occupancy[mIdx][i].push(slot);
                }

                if (slot > monthMaxSlot[mIdx]) monthMaxSlot[mIdx] = slot;
                const bottomPx = 10 + (slot * 28);

                if (placement === "inside") {
                    const bar = daysContainer.createDiv({ cls: `event-label-bar ${isRecur ? 'is-recurring' : ''}` });
                    bar.style.left = `${barLeft}px`;
                    bar.style.width = `${barWidth}px`;
                    bar.style.backgroundColor = color;
                    bar.style.bottom = `${bottomPx}px`;
                    bar.setText(title);
                    bar.setAttribute("aria-label", title);
                    bar.onclick = () => this.app.workspace.getLeaf().openFile(file);
                } else if (placement === "right") {
                    const wrapper = daysContainer.createDiv({
                        cls: `event-label-wrapper is-overflow-right ${isRecur ? 'is-recurring' : ''}`
                    });
                    wrapper.style.left = `${barLeft}px`;
                    wrapper.style.bottom = `${bottomPx}px`;
                    wrapper.setAttribute("aria-label", title);
                    wrapper.onclick = () => this.app.workspace.getLeaf().openFile(file);

                    const bar = wrapper.createDiv({ cls: "event-label-bar is-bar-only" });
                    bar.style.width = `${barWidth}px`;
                    bar.style.backgroundColor = color;

                    const label = wrapper.createSpan({ cls: "event-overflow-title", text: title });
                    label.style.maxWidth = `${overflowMaxWidth}px`;
                } else {
                    const wrapper = daysContainer.createDiv({
                        cls: `event-label-wrapper is-overflow-left ${isRecur ? 'is-recurring' : ''}`
                    });
                    wrapper.style.right = `${(TOTAL_COLS - 1 - endIndex) * CELL_WIDTH}px`;
                    wrapper.style.bottom = `${bottomPx}px`;
                    wrapper.setAttribute("aria-label", title);
                    wrapper.onclick = () => this.app.workspace.getLeaf().openFile(file);

                    const label = wrapper.createSpan({ cls: "event-overflow-title", text: title });
                    label.style.maxWidth = `${overflowMaxWidth}px`;

                    const bar = wrapper.createDiv({ cls: "event-label-bar is-bar-only" });
                    bar.style.width = `${barWidth}px`;
                    bar.style.backgroundColor = color;
                }
            });
        });

        measureEl.remove();

        // Render Sometime items per month and compute consistent row heights
        monthMeta.forEach(({ idx: mIdx }) => {
            const { rowEl, sometimeCell } = monthContainers[mIdx];
            const items = monthSometimeItems[mIdx];

            this.renderSometimeCellContent(sometimeCell, items, mIdx);

            const maxSlot = monthMaxSlot[mIdx];
            const datedHeight = maxSlot >= 0 ? Math.max(65, 45 + (maxSlot + 1) * 28) : 65;
            const sometimeHeight = this.sometimeCollapsed
                ? 65
                : Math.max(65, 16 + items.length * 28 + 30);
            const finalHeight = Math.max(datedHeight, sometimeHeight);

            rowEl.style.height = `${finalHeight}px`;
            rowEl.querySelectorAll('.day-cell').forEach(c => c.style.height = `${finalHeight}px`);
        });

        createHeader(calendarGrid, false);
    }

    renderVerticalGrid(calendarGrid, { dayLabels, monthMeta, monthDatedSegments, monthSometimeItems, TOTAL_COLS, todayDate }) {
        const V_ROW_HEIGHT = 28;
        const V_ROW_GAP = 2;
        const V_ROW_STEP = V_ROW_HEIGHT + V_ROW_GAP; // 30px
        const V_DAY_NUM_GUTTER = 30;
        const V_LANE_WIDTH = 112;
        const V_LANE_GAP = 4;
        const V_LANE_STEP = V_LANE_WIDTH + V_LANE_GAP;
        const V_COL_PAD_RIGHT = 6;

        const maxSometimeItems = monthSometimeItems.reduce((acc, arr) => Math.max(acc, arr.length), 0);
        const sometimeBandHeight = this.sometimeCollapsed
            ? 38
            : Math.max(64, 16 + maxSometimeItems * 28 + 30);

        const board = calendarGrid.createDiv({ cls: "v-linear-board" });

        const createDayHeaderColumn = (isLeft) => {
            const col = board.createDiv({ cls: `v-day-header-col ${isLeft ? 'is-left' : 'is-right'}` });
            col.createDiv({ cls: "v-month-header v-corner-spacer", text: "" });
            const daysList = col.createDiv({ cls: "v-days-container" });
            for (let i = 0; i < TOTAL_COLS; i++) {
                const isWeekend = (i % 7 === 0 || i % 7 === 6);
                daysList.createDiv({
                    cls: `v-day-cell header ${isWeekend ? 'weekend-tint' : ''}`,
                    text: dayLabels[i % 7]
                });
            }
            const sometimeHeader = col.createDiv({
                cls: `v-sometime-header ${this.sometimeCollapsed ? 'is-collapsed' : ''}`
            });
            sometimeHeader.style.minHeight = `${sometimeBandHeight}px`;
            if (isLeft) {
                sometimeHeader.setAttribute("role", "button");
                sometimeHeader.setAttribute("tabindex", "0");
                sometimeHeader.setAttribute("aria-label", this.sometimeCollapsed ? "Expand Sometime row" : "Collapse Sometime row");
                sometimeHeader.createSpan({
                    cls: "v-sometime-header-label",
                    text: this.sometimeCollapsed ? "⌄" : "Sometime ⌃"
                });
                const toggleSometime = () => {
                    this.sometimeCollapsed = !this.sometimeCollapsed;
                    this.render();
                };
                sometimeHeader.onclick = toggleSometime;
                sometimeHeader.onkeydown = (evt) => {
                    if (evt.key === "Enter" || evt.key === " ") {
                        evt.preventDefault();
                        toggleSometime();
                    }
                };
            }
        };

        createDayHeaderColumn(true);

        monthMeta.forEach(({ name: month, idx: mIdx, mStart, mEnd }) => {
            const segments = monthDatedSegments[mIdx];
            const occupancy = Array.from({ length: TOTAL_COLS }, () => []);
            let maxSlot = -1;

            // Assign vertical lanes (columns within this month)
            const placed = segments.map(seg => {
                let slot = 0;
                while (true) {
                    let collision = false;
                    for (let i = seg.startIndex; i <= seg.endIndex; i++) {
                        if (occupancy[i] && occupancy[i].includes(slot)) {
                            collision = true;
                            break;
                        }
                    }
                    if (!collision) break;
                    slot++;
                }
                for (let i = seg.startIndex; i <= seg.endIndex; i++) {
                    if (occupancy[i]) occupancy[i].push(slot);
                }
                if (slot > maxSlot) maxSlot = slot;
                return { ...seg, slot };
            });

            const laneCount = Math.max(1, maxSlot + 1);
            const colWidth = V_DAY_NUM_GUTTER + laneCount * V_LANE_WIDTH + (laneCount - 1) * V_LANE_GAP + V_COL_PAD_RIGHT;

            const col = board.createDiv({ cls: "v-month-col" });
            col.style.width = `${colWidth}px`;
            col.style.minWidth = `${colWidth}px`;

            col.createDiv({ cls: "v-month-header", text: month });

            const daysContainer = col.createDiv({ cls: "v-days-container" });
            const startDayIndex = mStart.getDay();

            for (let i = 0; i < TOTAL_COLS; i++) {
                const isWeekend = (i % 7 === 0 || i % 7 === 6);
                const dayNumber = i - startDayIndex + 1;
                const cell = daysContainer.createDiv({
                    cls: `day-cell v-day-cell ${isWeekend ? 'weekend-tint' : ''}`
                });
                if (dayNumber > 0 && dayNumber <= mEnd.getDate()) {
                    cell.createSpan({ text: dayNumber.toString(), cls: "day-number" });
                    const checkDate = new Date(this.currentYear, mIdx, dayNumber);
                    if (checkDate.getTime() === todayDate.getTime()) cell.addClass("is-today");
                } else {
                    cell.addClass("spacer");
                }
            }

            // Render dated event bars vertically within the month column
            placed.forEach(seg => {
                let spanLanes = 1;
                while (seg.slot + spanLanes < laneCount) {
                    let free = true;
                    for (let i = seg.startIndex; i <= seg.endIndex; i++) {
                        if (occupancy[i] && occupancy[i].includes(seg.slot + spanLanes)) {
                            free = false;
                            break;
                        }
                    }
                    if (!free) break;
                    spanLanes++;
                }

                const barTop = seg.startIndex * V_ROW_STEP + 2;
                const barHeight = seg.spanDays * V_ROW_STEP - V_ROW_GAP - 4;
                const barLeft = V_DAY_NUM_GUTTER + seg.slot * V_LANE_STEP;
                const barWidth = spanLanes * V_LANE_WIDTH + (spanLanes - 1) * V_LANE_GAP;

                const bar = daysContainer.createDiv({
                    cls: `v-event-bar ${seg.spanDays > 1 ? 'is-multi-day' : 'is-single-day'} ${seg.isRecur ? 'is-recurring' : ''}`
                });
                bar.style.top = `${barTop}px`;
                bar.style.height = `${Math.max(20, barHeight)}px`;
                bar.style.left = `${barLeft}px`;
                bar.style.width = `${barWidth}px`;
                bar.style.backgroundColor = seg.color;
                bar.createSpan({ cls: "v-event-title", text: seg.title });
                bar.setAttribute("aria-label", seg.title);
                bar.onclick = () => this.app.workspace.getLeaf().openFile(seg.file);
            });

            // Sometime band at bottom of month column
            const sometimeCell = col.createDiv({
                cls: `sometime-cell v-sometime-cell ${this.sometimeCollapsed ? 'is-collapsed' : ''}`
            });
            sometimeCell.style.minHeight = `${sometimeBandHeight}px`;
            this.renderSometimeCellContent(sometimeCell, monthSometimeItems[mIdx], mIdx);
        });

        createDayHeaderColumn(false);
    }

    renderSometimeCellContent(sometimeCell, items, mIdx) {
        if (this.sometimeCollapsed) {
            if (items.length > 0) {
                const badge = sometimeCell.createEl("button", {
                    cls: "sometime-collapsed-badge",
                    text: String(items.length)
                });
                badge.setAttribute("aria-label", items.map(i => i.title).join("\n"));
                badge.onclick = () => {
                    this.sometimeCollapsed = false;
                    this.render();
                };
            }
            return;
        }

        if (items.length > 0) {
            const listEl = sometimeCell.createDiv({ cls: "sometime-list" });
            items.forEach(item => {
                const chip = listEl.createDiv({
                    cls: `sometime-event-item ${item.isRecur ? 'is-recurring' : ''}`
                });
                const dot = chip.createSpan({ cls: `sometime-dot ${item.hasExplicitColor ? '' : 'is-uncategorized'}` });
                if (item.hasExplicitColor) {
                    dot.style.backgroundColor = item.color;
                }
                chip.createSpan({ cls: "sometime-event-title", text: item.title });
                chip.setAttribute("aria-label", item.category ? `${item.title} (${item.category})` : item.title);
                chip.onclick = () => this.app.workspace.getLeaf().openFile(item.file);
            });
        }

        const addBtn = sometimeCell.createEl("button", {
            cls: "add-sometime-btn",
            text: "+ Sometime"
        });
        addBtn.setAttribute("aria-label", `Add sometime event for ${MONTH_FULL_NAMES[mIdx]} ${this.currentYear}`);
        addBtn.onclick = () => {
            new AddEventModal(this.app, this.plugin, {
                isSometime: true,
                year: this.currentYear,
                month: mIdx
            }).open();
        };
    }
}

class AddEventModal extends obsidian.Modal {
    constructor(app, plugin, options = {}) {
        super(app);
        this.plugin = plugin;
        const now = new Date();
        this.initialIsSometime = Boolean(options.isSometime);
        this.initialYear = Number.isInteger(options.year) ? options.year : now.getFullYear();
        this.initialMonth = Number.isInteger(options.month) ? options.month : now.getMonth();
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("linear-cal-add-modal");

        let name = "";
        let category = this.plugin.settings.categories[0]?.name || "";
        let isSometime = this.initialIsSometime;
        let selectedYear = this.initialYear;
        let selectedMonth = this.initialMonth;

        const pad2 = (n) => String(n).padStart(2, '0');
        const today = new Date();
        let startDate = (selectedYear === today.getFullYear() && selectedMonth === today.getMonth())
            ? `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`
            : `${selectedYear}-${pad2(selectedMonth + 1)}-01`;
        let endDate = "";

        const headingEl = contentEl.createEl('h2');
        const updateHeading = () => {
            headingEl.setText(
                isSometime
                    ? `Sometime in ${MONTH_FULL_NAMES[selectedMonth]} ${selectedYear}`
                    : 'Add New Event'
            );
        };
        updateHeading();

        const submit = async () => {
            if (!name.trim()) {
                new obsidian.Notice("Event name is required");
                return;
            }
            if (isSometime) {
                if (!Number.isInteger(selectedYear) || selectedYear < 1000 || selectedYear > 9999) {
                    new obsidian.Notice("Please enter a valid 4-digit year");
                    return;
                }
                const sometimeStartDate = `${selectedYear}-${pad2(selectedMonth + 1)}-01`;
                await this.createEvent(name.trim(), category, sometimeStartDate, "", true);
            } else {
                if (!startDate) {
                    new obsidian.Notice("Start date is required");
                    return;
                }
                await this.createEvent(name.trim(), category, startDate, endDate, false);
            }
            this.close();
        };

        let nameInputEl = null;
        new obsidian.Setting(contentEl)
            .setName("Event Name")
            .addText(text => {
                nameInputEl = text.inputEl;
                text.setPlaceholder(isSometime ? "Name it" : "Event name");
                text.onChange(value => name = value);
                text.inputEl.addEventListener("keydown", (evt) => {
                    if (evt.key === "Enter") {
                        evt.preventDefault();
                        submit();
                    }
                });
            });

        // Category pills (matching quick visual picker + None option)
        const catSetting = new obsidian.Setting(contentEl).setName("Category");
        const pillsContainer = catSetting.controlEl.createDiv({ cls: "modal-category-pills" });
        const pillButtons = [];
        const renderPillSelection = () => {
            pillButtons.forEach(({ value, el }) => {
                if (value === category) el.addClass("is-selected");
                else el.removeClass("is-selected");
            });
        };

        this.plugin.settings.categories.forEach(c => {
            const pill = pillsContainer.createEl("button", {
                cls: "modal-category-pill",
                attr: { type: "button" }
            });
            const dot = pill.createSpan({ cls: "modal-category-dot" });
            dot.style.backgroundColor = c.color;
            pill.createSpan({ text: c.name });
            pill.onclick = () => {
                category = c.name;
                renderPillSelection();
            };
            pillButtons.push({ value: c.name, el: pill });
        });

        const nonePill = pillsContainer.createEl("button", {
            cls: "modal-category-pill is-none",
            text: "None",
            attr: { type: "button" }
        });
        nonePill.onclick = () => {
            category = "";
            renderPillSelection();
        };
        pillButtons.push({ value: "", el: nonePill });
        renderPillSelection();

        // Sometime toggle
        let dateFieldsContainer = null;
        let sometimeFieldsContainer = null;
        let startDateInputEl = null;
        let submitBtnComponent = null;

        const updateModeVisibility = () => {
            if (dateFieldsContainer) dateFieldsContainer.style.display = isSometime ? "none" : "";
            if (sometimeFieldsContainer) sometimeFieldsContainer.style.display = isSometime ? "" : "none";
            if (nameInputEl) nameInputEl.placeholder = isSometime ? "Name it" : "Event name";
            if (submitBtnComponent) submitBtnComponent.setButtonText(isSometime ? "Add ↵" : "Create Event");
            updateHeading();
        };

        new obsidian.Setting(contentEl)
            .setName("Sometime in month")
            .setDesc("Place in the month's Sometime column without a specific day")
            .addToggle(toggle => {
                toggle.setValue(isSometime);
                toggle.onChange(value => {
                    isSometime = value;
                    updateModeVisibility();
                });
            });

        // Sometime month/year controls
        sometimeFieldsContainer = contentEl.createDiv({ cls: "modal-sometime-fields" });
        new obsidian.Setting(sometimeFieldsContainer)
            .setName("Month")
            .addDropdown(drop => {
                MONTH_FULL_NAMES.forEach((mName, idx) => drop.addOption(String(idx), mName));
                drop.setValue(String(selectedMonth));
                drop.onChange(value => {
                    selectedMonth = parseInt(value, 10);
                    startDate = `${selectedYear}-${pad2(selectedMonth + 1)}-01`;
                    if (startDateInputEl) startDateInputEl.value = startDate;
                    updateHeading();
                });
            });

        new obsidian.Setting(sometimeFieldsContainer)
            .setName("Year")
            .addText(text => {
                text.inputEl.type = "number";
                text.setValue(String(selectedYear));
                text.onChange(value => {
                    const parsed = parseInt(value, 10);
                    if (!isNaN(parsed)) {
                        selectedYear = parsed;
                        startDate = `${selectedYear}-${pad2(selectedMonth + 1)}-01`;
                        if (startDateInputEl) startDateInputEl.value = startDate;
                        updateHeading();
                    }
                });
            });

        // Specific date controls
        dateFieldsContainer = contentEl.createDiv({ cls: "modal-date-fields" });
        new obsidian.Setting(dateFieldsContainer)
            .setName("Start Date")
            .addText(text => {
                startDateInputEl = text.inputEl;
                text.inputEl.type = "date";
                text.setValue(startDate);
                text.onChange(value => startDate = value);
            });

        new obsidian.Setting(dateFieldsContainer)
            .setName("End Date (Optional)")
            .addText(text => {
                text.inputEl.type = "date";
                text.onChange(value => endDate = value);
            });

        new obsidian.Setting(contentEl)
            .addButton(btn => {
                submitBtnComponent = btn;
                btn.setButtonText(isSometime ? "Add ↵" : "Create Event")
                    .setCta()
                    .onClick(submit);
            });

        updateModeVisibility();

        setTimeout(() => {
            if (nameInputEl) nameInputEl.focus();
        }, 10);
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }

    async createEvent(name, category, startDate, endDate, isSometime = false) {
        const folderPath = this.plugin.settings.eventsFolder || "Linear Calendar Events";
        const sanitizedName = name.replace(/[\\/:*?"<>|]/g, "").trim();
        if (!sanitizedName) {
            new obsidian.Notice("Event name contains no valid filename characters");
            return;
        }
        const fileName = `${sanitizedName}.md`;
        const filePath = `${folderPath}/${fileName}`;

        try {
            if (!this.app.vault.getAbstractFileByPath(folderPath)) {
                await this.app.vault.createFolder(folderPath);
            }

            const frontmatter = [
                "---",
                `tags: ${this.plugin.settings.triggerTag.replace(/^#/, '')}`
            ];
            if (category) frontmatter.push(`category: ${category}`);
            frontmatter.push(`start_date: ${startDate}`);
            if (isSometime) {
                frontmatter.push(`sometime: true`);
            } else if (endDate) {
                frontmatter.push(`end_date: ${endDate}`);
            }
            frontmatter.push("---\n");

            await this.app.vault.create(filePath, frontmatter.join("\n"));
            new obsidian.Notice(`Event "${name}" created!`);

            // Trigger a refresh if the view is open
            setTimeout(() => {
                this.app.workspace.getLeavesOfType(VIEW_TYPE_LINEAR_CALENDAR).forEach(l => l.view.render());
            }, 300);

        } catch (err) {
            new obsidian.Notice("Error creating event file: " + err.message);
            console.error(err);
        }
    }
}

class LinearCalendarSettingTab extends obsidian.PluginSettingTab {
    constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
    display() {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.createEl('h2', { text: 'Linear Year Map Settings' });
        new obsidian.Setting(containerEl).setName('Trigger Tag').addText(text => text.setValue(this.plugin.settings.triggerTag).onChange(async (v) => { this.plugin.settings.triggerTag = v; await this.plugin.saveSettings(); }));
        new obsidian.Setting(containerEl).setName('Default Events Folder').addText(text => text.setValue(this.plugin.settings.eventsFolder).onChange(async (v) => { this.plugin.settings.eventsFolder = v; await this.plugin.saveSettings(); }));
        new obsidian.Setting(containerEl).setName('Default Layout').addDropdown(drop => drop
            .addOption('horizontal', 'Horizontal')
            .addOption('vertical', 'Vertical')
            .setValue(this.plugin.settings.layout || 'horizontal')
            .onChange(async (v) => {
                this.plugin.settings.layout = v;
                this.app.workspace.getLeavesOfType(VIEW_TYPE_LINEAR_CALENDAR).forEach(l => {
                    if (l.view) l.view.layout = v;
                });
                await this.plugin.saveSettings();
            }));
        this.plugin.settings.categories.forEach((cat, idx) => {
            new obsidian.Setting(containerEl).addText(t => t.setValue(cat.name).onChange(async (v) => { this.plugin.settings.categories[idx].name = v; await this.plugin.saveSettings(); }))
                .addColorPicker(c => c.setValue(cat.color).onChange(async (v) => { this.plugin.settings.categories[idx].color = v; await this.plugin.saveSettings(); }))
                .addButton(b => b.setIcon('trash').onClick(async () => { this.plugin.settings.categories.splice(idx, 1); await this.plugin.saveSettings(); this.display(); }));
        });
        new obsidian.Setting(containerEl).addButton(b => b.setButtonText('Add Category').onClick(async () => { this.plugin.settings.categories.push({ name: 'New', color: '#ccc' }); await this.plugin.saveSettings(); this.display(); }));
    }
}

class LinearCalendarPlugin extends obsidian.Plugin {
    async onload() {
        await this.loadSettings();
        this.registerView(VIEW_TYPE_LINEAR_CALENDAR, (l) => new LinearCalendarView(l, this));
        this.addSettingTab(new LinearCalendarSettingTab(this.app, this));
        this.addRibbonIcon("calendar-days", "Open Year Map", () => this.activateView());

        this.addCommand({
            id: 'open-linear-calendar',
            name: 'Open Year Map',
            callback: () => {
                this.activateView();
            }
        });

        this.addCommand({
            id: 'add-linear-calendar-event',
            name: 'Add New Event',
            callback: () => {
                new AddEventModal(this.app, this).open();
            }
        });
    }
    async loadSettings() { this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData()); }
    async saveSettings() { await this.saveData(this.settings); this.app.workspace.getLeavesOfType(VIEW_TYPE_LINEAR_CALENDAR).forEach(l => l.view.render()); }
    async activateView() {
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType(VIEW_TYPE_LINEAR_CALENDAR)[0];
        if (!leaf) {
            leaf = obsidian.Platform?.isMobile
                ? workspace.getLeaf('tab')
                : (workspace.getRightLeaf(false) || workspace.getLeaf('tab'));
        }
        if (!leaf) return;
        await leaf.setViewState({ type: VIEW_TYPE_LINEAR_CALENDAR, active: true });
        workspace.revealLeaf(leaf);
    }
}

module.exports = LinearCalendarPlugin;
