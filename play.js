"use strict"

/* global view, player, static_view, send_action, send_query, update_zoom */

let mapData = null
let geom = null
let mapContent = null
let hexEls = {}
let unitEls = {}
let selectedUnit = null
let unitInfo = null
let selectedDeploy = null
let deployHexes = []
let selectedCasualty = null
let casualtyHexes = []
let selectedPara = null
let paraHexes = []
let gridVisible = true
let railControlVisible = false
let logGroup = null

const ui = {}

const PHASE_GROUPS = [
	["德军第一次行动", ["补充（每年）", "增援（1）", "移动", "战斗"]],
	["德军第二次行动", ["增援（2）", "移动", "战斗"]],
	["苏军第一次行动", ["补充", "增援（1）", "移动", "空降（仅雪天）", "战斗"]],
	["苏军第二次行动", ["增援（2）", "移动", "战斗", "部署游击队"]],
	["", ["回合结束"]],
]

function el(tag, cls, text) {
	const node = document.createElement(tag)
	if (cls) node.className = cls
	if (text != null) node.textContent = text
	return node
}

function sideOfPlayer() {
	return player === "Axis" ? "德方" : "苏方"
}

function cacheUi() {
	for (const id of ["map", "hex_layer", "unit_layer", "phase_list", "turn_info", "phase_actions", "hex_status", "axis_stat", "soviet_stat", "log"])
		ui[id] = document.getElementById(id)
	for (const id of ["crt_dialog", "arrivals_dialog", "terrain_dialog", "casualties_dialog", "choice_dialog"])
		ui[id] = document.getElementById(id)
	for (const id of ["crt_dialog_body", "arrivals_dialog_body", "terrain_dialog_body", "casualties_dialog_body", "choice_dialog_body"])
		ui[id] = document.getElementById(id)
}

function installDialogBackdrops() {
	for (const id of ["crt_dialog", "arrivals_dialog", "terrain_dialog", "casualties_dialog"]) {
		const dialog = document.getElementById(id)
		if (!dialog) continue
		dialog.addEventListener("click", event => {
			if (event.target === dialog) dialog.close()
		})
	}
}

function open_dialog(id) {
	const dialog = document.getElementById(id)
	if (!dialog) return
	if (id === "casualties_dialog") renderCasualties()
	if (id === "crt_dialog") renderCrt()
	if (id === "arrivals_dialog") renderArrivals()
	if (id === "terrain_dialog") renderTerrain()
	if (!dialog.open) dialog.showModal()
}

function close_dialog(id) {
	const dialog = document.getElementById(id)
	if (dialog && dialog.open) dialog.close()
}

// ---------------------------------------------------------------- 初始化

function on_init(scenario, options, sv) {
	cacheUi()
	installDialogBackdrops()
	if (sv && sv.geometry) geom = sv.geometry
	fetch("map.json")
		.then(response => response.json())
		.then(data => {
			mapData = data
			geom = data.geometry
			renderMap()
			if (view) on_update()
		})
		.catch(error => console.error("map.json 加载失败", error))
}

function centerOf(tile) {
	return {
		x: geom.x0 + tile.q * geom.dx,
		y: geom.y0 + (tile.r + (1 - (tile.q & 1)) * 0.5) * geom.dy,
	}
}

function parseLabel(label) {
	const parts = String(label).split(/([A-Z]+)(\d+)/).filter(Boolean)
	if (parts.length < 2) return null
	const q = (parts[0].length - 1) * 26 + (parts[0].charCodeAt(0) - 65)
	return { q, r: parseInt(parts[1], 10) - 1 }
}

function hexDistance(a, b) {
	const dq = a.q - b.q
	const dr = (a.r - Math.ceil(a.q / 2)) - (b.r - Math.ceil(b.q / 2))
	const ds = -dq - dr
	return (Math.abs(dq) + Math.abs(ds) + Math.abs(dr)) / 2
}

function renderMap() {
	if (!mapData || !ui.map) return
	ui.map.replaceChildren()
	let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
	for (const tile of mapData.tiles) {
		const c = centerOf(tile)
		minX = Math.min(minX, c.x - geom.dx / 2)
		maxX = Math.max(maxX, c.x + geom.dx / 2)
		minY = Math.min(minY, c.y - geom.dy / 2)
		maxY = Math.max(maxY, c.y + geom.dy / 2)
	}
	mapContent = {
		ox: -minX,
		oy: -minY,
		w: Math.max(mapData.width, maxX - minX),
		h: Math.max(mapData.height, maxY - minY),
	}
	ui.map.style.width = mapContent.w + "px"
	ui.map.style.height = mapContent.h + "px"

	const img = el("img", "map-image")
	img.src = mapData.image
	img.alt = "苏联卫国战争地图"
	img.width = mapData.width
	img.height = mapData.height
	img.style.left = mapContent.ox + "px"
	img.style.top = mapContent.oy + "px"
	img.addEventListener("load", () => {
		if (typeof update_map_size === "function") update_map_size(mapContent.w, mapContent.h)
		if (typeof update_zoom === "function") update_zoom()
	})
	ui.map.appendChild(img)

	const hexLayer = el("div", "layer")
	hexLayer.id = "hex_layer"
	ui.map.appendChild(hexLayer)
	ui.hex_layer = hexLayer
	hexEls = {}
	for (const tile of mapData.tiles) {
		const c = centerOf(tile)
		const hex = el("div", "hex")
		hex.dataset.label = tile.label
		hex.dataset.q = tile.q
		hex.dataset.r = tile.r
		hex.style.left = (c.x - geom.dx / 2 + mapContent.ox) + "px"
		hex.style.top = (c.y - geom.dy / 2 + mapContent.oy) + "px"
		hex.style.width = geom.dx + "px"
		hex.style.height = geom.dy + "px"
		hex.addEventListener("click", event => {
			event.stopPropagation()
			onHexClick(tile)
		})
		hex.addEventListener("mouseenter", () => showHexStatus(tile))
		hexLayer.appendChild(hex)
		hexEls[tile.label] = hex
	}

	const unitLayer = el("div", "layer")
	unitLayer.id = "unit_layer"
	ui.map.appendChild(unitLayer)
	ui.unit_layer = unitLayer

	fitToWidth()
}

function fitToWidth() {
	const mapwrap = document.getElementById("mapwrap")
	if (mapwrap) mapwrap.dataset.fit = "width"
	if (typeof update_map_size === "function" && mapContent) update_map_size(mapContent.w, mapContent.h)
	if (typeof update_zoom === "function") update_zoom()
}

function toggle_grid() {
	gridVisible = !gridVisible
	if (ui.hex_layer) ui.hex_layer.style.display = gridVisible ? "" : "none"
	const menu = document.getElementById("grid_menu")
	if (menu) {
		menu.classList.toggle("checked", gridVisible)
		menu.classList.toggle("unchecked", !gridVisible)
	}
}

function toggle_rail_control() {
	railControlVisible = !railControlVisible
	renderRailControl()
	const menu = document.getElementById("rail_menu")
	if (menu) {
		menu.classList.toggle("checked", railControlVisible)
		menu.classList.toggle("unchecked", !railControlVisible)
	}
}

function renderRailControl() {
	if (!view) return
	for (const [label, owner] of Object.entries(view.rails || {})) {
		const hex = hexEls[label]
		if (!hex) continue
		hex.classList.toggle("rail-axis", railControlVisible && owner === "德方")
		hex.classList.toggle("rail-soviet", railControlVisible && owner === "苏方")
	}
}

// 顶部操作区（对齐 bcs 的 header 主按钮）
function renderHeaderActions() {
	const container = document.getElementById("actions")
	if (!container) return
	container.replaceChildren()
	if (!view || view.winner || view.pending) return
	if (view.active && player !== view.active) return
	const actions = view.actions || {}
	if (actions.end_phase) {
		const label = view.phase.endsWith(" · 战斗") && !view.resolving ? "结束战斗计划" : "结束阶段"
		container.appendChild(actionButton(label, () => act("end_phase"), true))
	}
	if (actions.end_turn) container.appendChild(actionButton("结束回合", () => act("end_turn"), true))
}

// ---------------------------------------------------------------- 渲染

function stackOffsets(count) {
	const result = []
	for (let i = 0; i < count; i++) {
		const shift = Math.min(i, 5) * 4
		result.push([shift, -shift])
	}
	return result
}

function renderUnits() {
	if (!ui.unit_layer || !view) return
	ui.unit_layer.replaceChildren()
	unitEls = {}
	const groups = new Map()
	for (const unit of view.units) {
		if (!groups.has(unit.label)) groups.set(unit.label, [])
		groups.get(unit.label).push(unit)
	}
	const moving = view.phase.endsWith(" · 移动")
	for (const [label, units] of groups) {
		const tile = parseLabel(label)
		if (!tile) continue
		const c = centerOf(tile)
		const offsets = stackOffsets(units.length)
		units.forEach((unit, index) => {
			const [dx, dy] = offsets[index]
			const div = el("div", "unit")
			div.dataset.id = unit.id
			div.style.left = (c.x - 29 + dx + mapContent.ox) + "px"
			div.style.top = (c.y - 29 + dy + mapContent.oy) + "px"
			const img = el("img")
			img.src = unit.image
			img.alt = unit.name
			img.draggable = false
			div.appendChild(img)
			if (units.length > 1 && index === units.length - 1) {
				div.appendChild(el("div", "stack_badge", String(units.length)))
			}
			if (unit.id === selectedUnit) div.classList.add("selected")
			if (moving && unit.side === sideOfPlayer() && (unit.ended || (unit.move > 0 && unit.movementLeft === 0))) div.classList.add("moved")
			div.addEventListener("click", event => {
				event.stopPropagation()
				onUnitClick(unit)
			})
			ui.unit_layer.appendChild(div)
			unitEls[unit.id] = div
		})
	}
}

function renderPhases() {
	if (!ui.phase_list || !view) return
	ui.phase_list.replaceChildren()
	for (const [group, steps] of PHASE_GROUPS) {
		if (group) ui.phase_list.appendChild(el("div", "phase_group", group))
		for (const step of steps) {
			const full = group ? group + " · " + step : step
			const item = el("div", "phase_item", step)
			if (view.phase === full) item.classList.add("current")
			ui.phase_list.appendChild(item)
		}
	}
}

function renderHud() {
	if (!view) return
	const stats = view.stats || {}
	if (ui.axis_stat) ui.axis_stat.textContent = "城市 " + (stats.axisCities || 0) + " · 伤亡 " + (stats.axisCasualties || 0)
	if (ui.soviet_stat) ui.soviet_stat.textContent = "城市 " + (stats.sovietCities || 0) + " · 伤亡 " + (stats.sovietCasualties || 0)
	const roleAxis = document.getElementById("role_Axis")
	const roleSoviet = document.getElementById("role_Soviet")
	if (roleAxis) roleAxis.classList.toggle("active", view.active === "Axis")
	if (roleSoviet) roleSoviet.classList.toggle("active", view.active === "Soviet")
	if (ui.turn_info) {
		ui.turn_info.replaceChildren()
		ui.turn_info.appendChild(el("div", null, "第 " + view.round + " 回合 · " + view.year + " 年 " + view.month))
		ui.turn_info.appendChild(el("div", "weather", "天气 " + view.weather + (view.winner ? " · " + view.winner + "胜利" : "")))
		ui.turn_info.appendChild(el("div", null,
			"铁路 德 " + stats.railAxis + "/" + stats.railAxisLimit + " · 苏 " + stats.railSoviet + "/" + stats.railSovietLimit
			+ "　登陆 德 " + stats.landingsAxis + " · 苏 " + stats.landingsSoviet))
		ui.turn_info.appendChild(el("div", null,
			"斯图卡 " + stats.stukas + " · 苏军补员 " + stats.sovietReplacement))
	}
}

function actionButton(text, handler, primary) {
	const button = el("button", primary ? "primary" : null, text)
	button.type = "button"
	button.addEventListener("click", handler)
	return button
}

function unitButton(unit, label, handler, selected) {
	const button = el("button", "pending_unit" + (selected ? " selected" : ""))
	button.type = "button"
	if (unit.image) {
		const img = el("img")
		img.src = unit.image
		img.alt = unit.name
		button.appendChild(img)
	}
	button.appendChild(el("span", null, label || unit.name))
	button.addEventListener("click", handler)
	return button
}

function renderPhaseActions() {
	if (!ui.phase_actions || !view) return
	ui.phase_actions.replaceChildren()
	if (player === "Observer") {
		ui.phase_actions.appendChild(el("div", "hint", "观战中：等待玩家操作。"))
		return
	}
	if (view.winner) {
		ui.phase_actions.appendChild(el("div", "action_title", view.winner + "胜利"))
		return
	}
	if (view.pending) {
		const sideName = view.pending.side === "Axis" ? "轴心" : "苏联"
		ui.phase_actions.appendChild(el("div", "hint", "等待" + sideName + "选择" + (view.pending.type === "loss" ? "损失单位" : "撤退格") + "。"))
		return
	}
	if (view.active && player !== view.active) {
		ui.phase_actions.appendChild(el("div", "hint", "等待" + (view.active === "Axis" ? "轴心" : "苏联") + "操作。"))
		return
	}
	const actions = view.actions || {}

	if (view.choosingStackLosses) {
		ui.phase_actions.appendChild(el("div", "action_title", "超堆叠 · 选择损失单位"))
		for (const label of view.overstacks || []) {
			for (const unit of view.units.filter(item => item.label === label && item.side === sideOfPlayer())) {
				ui.phase_actions.appendChild(unitButton(unit, unit.name + " @ " + label, () => act("stack_loss", { unit: unit.id })))
			}
		}
		return
	}

	if (actions.deploy) {
		const pending = view.pending_deployment || []
		ui.phase_actions.appendChild(el("div", "action_title", "待部署 · " + pending.length + " 枚"))
		for (const item of pending) {
			const name = item.asset.split("/")[1].replace(/\.svg$/, "")
			const selected = selectedDeploy === item.asset
			ui.phase_actions.appendChild(unitButton(
				{ image: item.image, name },
				name + " · " + item.zone,
				() => selectDeploy(item.asset),
				selected,
			))
		}
	}

	if (actions.choose_reinforcement) {
		ui.phase_actions.appendChild(el("div", "action_title", "换装/撤离 · 选择单位"))
		for (const unit of view.reinforcement_candidates || []) {
			ui.phase_actions.appendChild(unitButton(unit, unit.label, () => act("choose_reinforcement", { unit: unit.id })))
		}
	}

	if (actions.replace) {
		const replacement = view.replacement || { candidates: [], limit: 0, spent: 0 }
		ui.phase_actions.appendChild(el("div", "action_title", "补员 · 剩余额度 " + (replacement.limit - replacement.spent)))
		for (const item of replacement.candidates || []) {
			const selected = selectedCasualty === item.index
			ui.phase_actions.appendChild(unitButton(
				{ image: item.image, name: item.asset.split("/")[1].replace(/\.svg$/, "") + " · " + item.cost },
				null,
				() => selectCasualty(item.index),
				selected,
			))
		}
	}

	if (actions.drop) {
		ui.phase_actions.appendChild(el("div", "action_title", "空降 · 预备队 " + (view.airborne_reserve || []).length + " 枚"))
		for (const asset of view.airborne_reserve || []) {
			const name = asset.split("/")[1].replace(/\.svg$/, "")
			ui.phase_actions.appendChild(unitButton(
				{ image: "counters/soviet/" + name + ".png", name },
				null,
				() => selectPara(asset),
				selectedPara === asset,
			))
		}
	}

	if (actions.end_phase) {
		const label = view.phase.endsWith(" · 战斗") && !view.resolving ? "结束战斗计划" : "结束阶段"
		ui.phase_actions.appendChild(actionButton(label, () => act("end_phase"), true))
	}
	if (actions.resolve_battle) {
		ui.phase_actions.appendChild(el("div", "hint", "点击地图上的战斗记号结算。"))
	}
	if (actions.plan_attack) {
		ui.phase_actions.appendChild(el("div", "hint", "点击敌军格制定攻势（自动加入相邻友军）。"))
	}
	if ((view.battles || []).length) {
		ui.phase_actions.appendChild(el("div", "action_title", (view.resolving ? "待结算战斗 · " : "战斗计划 · ") + view.battles.length + " 场"))
		for (const battle of view.battles) {
			const row = el("div", "battle_row")
			let text = battle.targets.join("、")
			if (battle.result) text += " · " + battle.header + " 列 · " + battle.result + (battle.roll ? "（骰 " + battle.roll + "）" : "")
			else if (battle.column >= 0) text += " · " + battle.odds + (battle.header !== battle.odds ? " → " + battle.header + " 列" : " 列")
			else text += " · 低于 1:6"
			row.textContent = text
			ui.phase_actions.appendChild(row)
			if (!battle.result && battle.crt && battle.crt.length) {
				const strip = el("div", "crt_strip")
				battle.crt.forEach((value, i) => {
					strip.appendChild(el("span", "crt_chip crt-" + value.toLowerCase(), (i + 1) + " " + value))
				})
				ui.phase_actions.appendChild(strip)
			}
			if (!battle.result && battle.hqOptions && battle.hqOptions.length) {
				const hqRow = el("div", "hq_row")
				if (battle.hq != null) {
					const hq = battle.hqOptions.find(item => item.id === battle.hq)
					hqRow.appendChild(actionButton("取消 HQ" + (hq ? "（" + hq.label + "）" : ""), () => act("set_hq", { target: battle.target, unit: null })))
				} else {
					for (const hq of battle.hqOptions)
						hqRow.appendChild(actionButton("HQ 支援 · " + hq.label, () => act("set_hq", { target: battle.target, unit: hq.id })))
				}
				ui.phase_actions.appendChild(hqRow)
			}
		}
	}
	if (actions.move) {
		ui.phase_actions.appendChild(el("div", "hint", "选中单位后点击高亮格移动；金框为铁路移动。"))
	}
}

function renderHexStatus(tile) {
	if (!ui.hex_status || !view) return
	ui.hex_status.replaceChildren()
	if (!tile) {
		ui.hex_status.appendChild(el("div", "hint", "悬停查看棋格详情。"))
		return
	}
	const label = tile.label
	ui.hex_status.appendChild(el("div", "hex_title", "棋格 " + label + " · " + (tile.terrain || "")))
	const cityOwner = view.cities && view.cities[label]
	if (cityOwner) ui.hex_status.appendChild(el("div", null, "城市控制 " + cityOwner))
	const railOwner = view.rails && view.rails[label]
	if (railOwner) ui.hex_status.appendChild(el("div", null, "铁路 " + railOwner))
	for (const unit of view.units.filter(item => item.label === label)) {
		const row = el("div", "unit_row")
		const img = el("img")
		img.src = unit.image
		row.appendChild(img)
		row.appendChild(el("span", null, unit.name + " · 攻 " + unit.factor + " · 移 " + unit.move))
		if (unit.id === selectedUnit) row.appendChild(el("span", null, "（选中）"))
		ui.hex_status.appendChild(row)
	}
}

function showHexStatus(tile) {
	const tileData = mapData && mapData.tiles.find(item => item.label === tile.label)
	renderHexStatus(tileData || tile)
}

function renderHighlights() {
	for (const hex of Object.values(hexEls))
		hex.classList.remove("reach", "rail", "sea", "deploy", "target", "battle", "selected")

	if (unitInfo) {
		for (const label of unitInfo.reachable || []) hexEls[label] && hexEls[label].classList.add("reach")
		for (const label of unitInfo.rail || []) hexEls[label] && hexEls[label].classList.add("rail")
		for (const item of unitInfo.sea || []) hexEls[item.label] && hexEls[item.label].classList.add("sea")
		for (const item of unitInfo.invasion || []) hexEls[item.label] && hexEls[item.label].classList.add("sea")
	}
	for (const label of deployHexes) hexEls[label] && hexEls[label].classList.add("deploy")
	for (const label of casualtyHexes) hexEls[label] && hexEls[label].classList.add("deploy")
	for (const label of paraHexes) hexEls[label] && hexEls[label].classList.add("deploy")

	if (view && view.actions && view.actions.plan_attack) {
		const own = view.units.filter(unit => unit.side === sideOfPlayer())
		const seen = new Set()
		for (const unit of own) {
			const hex = parseLabel(unit.label)
			if (!hex) continue
			for (const enemy of view.units) {
				if (!enemy.side || enemy.side === sideOfPlayer() || seen.has(enemy.label)) continue
				const target = parseLabel(enemy.label)
				if (target && hexDistance(hex, target) === 1) {
					seen.add(enemy.label)
					hexEls[enemy.label] && hexEls[enemy.label].classList.add("target")
				}
			}
		}
	}

	for (const battle of (view && view.battles) || []) {
		for (const label of battle.targets) {
			if (hexEls[label]) hexEls[label].classList.add(view.resolving ? "target" : "battle")
		}
	}

	if (selectedUnit && view) {
		const unit = view.units.find(item => item.id === selectedUnit)
		if (unit && hexEls[unit.label]) hexEls[unit.label].classList.add("selected")
	}
}

function renderChoiceDialog() {
	const dialog = ui.choice_dialog
	const body = ui.choice_dialog_body
	if (!dialog || !body) return
	const pending = view && view.pending
	if (!pending || pending.side !== player) {
		if (dialog.open) dialog.close()
		return
	}
	body.replaceChildren()
	body.appendChild(el("div", "action_title",
		(pending.type === "loss" ? "选择损失单位" : "选择撤退格") + " · 战斗 " + pending.battle))
	const grid = el("div", "choice_grid")
	for (const option of pending.options || []) {
		const box = el("div", "choice_unit")
		const img = el("img")
		img.src = option.image
		img.alt = option.asset
		box.appendChild(img)
		box.appendChild(el("div", null, option.asset.split("/")[1].replace(/\.svg$/, "") + " @ " + option.label))
		if (pending.type === "loss") {
			box.addEventListener("click", () => act("choose", { unit: option.id }))
			box.style.cursor = "pointer"
		} else {
			for (const hex of option.hexes || []) {
				const button = el("button", "choice_hex", "撤退至 " + hex)
				button.type = "button"
				button.addEventListener("click", () => act("choose", { unit: option.id, hex }))
				box.appendChild(button)
			}
		}
		grid.appendChild(box)
	}
	body.appendChild(grid)
	if (!dialog.open) dialog.showModal()
}

// ---------------------------------------------------------------- 弹窗内容

function renderCrt() {
	const body = ui.crt_dialog_body
	if (!body || !static_view) return
	body.replaceChildren()
	const table = el("table")
	const head = el("tr")
	head.appendChild(el("th", null, "骰点"))
	for (const header of static_view.crtHeaders || []) head.appendChild(el("th", null, header))
	table.appendChild(head)
	for (let roll = 0; roll < 6; roll++) {
		const row = el("tr")
		row.appendChild(el("td", null, String(roll + 1)))
		for (let col = 0; col < (static_view.crtHeaders || []).length; col++) {
			const value = static_view.crt[roll][col]
			const cell = el("td", "crt-" + value.toLowerCase(), value)
			row.appendChild(cell)
		}
		table.appendChild(row)
	}
	body.appendChild(table)
	body.appendChild(el("p", null, "AE/DE 全灭 · A1/D1 损失并撤退 · AR/DR 撤退 · EX 双方各损失一枚 · C 无事 · AS/DS 投降（AS 为攻方不足 1:6）"))
}

function renderArrivals() {
	const body = ui.arrivals_dialog_body
	if (!body || !static_view) return
	body.replaceChildren()
	const groups = new Map()
	for (const entry of static_view.arrivals || []) {
		const [year, month, phase] = entry.key.split("/")
		const key = year + " 年 " + month + " 月 · " + phase
		if (!groups.has(key)) groups.set(key, [])
		for (const row of entry.rows) groups.get(key).push(row)
	}
	const table = el("table")
	const head = el("tr")
	for (const text of ["回合", "阵营", "单位", "数量", "城市", "备注"]) head.appendChild(el("th", null, text))
	table.appendChild(head)
	for (const [key, rows] of groups) {
		const [year, month] = key.split(" 年 ")
		for (const row of rows) {
			const tr = el("tr")
			tr.appendChild(el("td", null, year + " 年 " + month))
			tr.appendChild(el("td", null, row.asset.split("/")[0]))
			tr.appendChild(el("td", null, row.asset.split("/")[1].replace(/\.svg$/, "")))
			tr.appendChild(el("td", null, String(row.count)))
			tr.appendChild(el("td", null, row.city || "边界"))
			tr.appendChild(el("td", null, row.exchange ? "换装" : ""))
			table.appendChild(tr)
		}
	}
	body.appendChild(table)
}

function renderTerrain() {
	const body = ui.terrain_dialog_body
	if (!body) return
	body.replaceChildren()
	const lines = [
		["地形", "效果"],
		["大城市", "守方战斗力 ×2"],
		["山地", "守方战斗力 ×2；非山地单位进入即停止"],
		["河流", "所有攻击者都在河流格时守方 ×2（第 1 回合德军第一次战斗除外）"],
		["森林", "非步兵单位进入即停止；守方在 DR/D1/EX 时免撤退"],
		["沼泽", "降雪时不可进入，否则进入即停止"],
		["水域", "不可进入"],
		["铁路", "铁路移动与补给网"],
	]
	const table = el("table")
	for (const [left, right] of lines) {
		const tr = el("tr")
		tr.appendChild(el("th", null, left))
		tr.appendChild(el("td", null, right))
		table.appendChild(tr)
	}
	body.appendChild(table)
	body.appendChild(el("h3", null, "天气"))
	body.appendChild(el("p", null, "1–2 月固定降雪；3–4 月掷骰（晴朗/晴朗/轻泥泞/轻泥泞/泥泞/降雪）；5–6 月晴朗；7–8 月晴朗；9–10 月掷骰（晴朗/晴朗/晴朗/轻泥泞/轻泥泞/泥泞）；11–12 月掷骰（晴朗/轻泥泞/泥泞/降雪/降雪/降雪）。"))
	body.appendChild(el("p", null, "移动修正：降雪移动力减半（向上取整）；泥泞上限 2；轻泥泞上限 4。"))
}

function renderCasualties() {
	const body = ui.casualties_dialog_body
	if (!body || !view) return
	body.replaceChildren()
	const list = view.casualties || []
	body.appendChild(el("div", "action_title", "伤亡池 · " + list.length + " 枚"))
	const table = el("table")
	for (const asset of list) {
		const tr = el("tr")
		tr.appendChild(el("td", null, asset.split("/")[0]))
		tr.appendChild(el("td", null, asset.split("/")[1].replace(/\.svg$/, "")))
		table.appendChild(tr)
	}
	body.appendChild(table)
}

// ---------------------------------------------------------------- 交互

function act(verb, noun) {
	if (typeof send_action === "function") send_action(verb, noun)
}

function onUnitClick(unit) {
	if (!view || view.pending || view.winner) return
	if (view.actions && view.actions.plan_attack && unit.side !== sideOfPlayer()) {
		const target = parseLabel(unit.label)
		const selected = selectedUnit ? view.units.find(item => item.id === selectedUnit) : null
		const selectedHex = selected ? parseLabel(selected.label) : null
		const adjacent = selected && selected.side === sideOfPlayer() && selectedHex && hexDistance(selectedHex, target) === 1
		act("plan_attack", { hex: unit.label, unit: adjacent ? selectedUnit : undefined })
		return
	}
	selectUnit(unit.id)
}

function selectUnit(id) {
	selectedUnit = id
	unitInfo = null
	selectedDeploy = null
	deployHexes = []
	selectedCasualty = null
	casualtyHexes = []
	selectedPara = null
	paraHexes = []
	if (typeof send_query === "function") send_query("unit", { unit: id })
	renderUnits()
	renderHighlights()
	const unit = view && view.units.find(item => item.id === id)
	if (unit) {
		const tile = mapData && mapData.tiles.find(item => item.label === unit.label)
		renderHexStatus(tile || { label: unit.label, terrain: "" })
	}
	renderPhaseActions()
}

function selectDeploy(asset) {
	selectedDeploy = asset
	deployHexes = []
	if (typeof send_query === "function") send_query("deploy", { asset })
	renderPhaseActions()
}

function selectCasualty(index) {
	selectedCasualty = index
	casualtyHexes = []
	if (typeof send_query === "function") send_query("replacement", { index })
	renderPhaseActions()
}

function selectPara(asset) {
	selectedPara = asset
	paraHexes = []
	if (typeof send_query === "function") send_query("drop", { asset })
	renderPhaseActions()
}

function onHexClick(tile) {
	if (!view || view.pending || view.winner) return
	const label = tile.label

	if (selectedDeploy && deployHexes.includes(label)) {
		act("deploy", { asset: selectedDeploy, hex: label })
		return
	}
	if (selectedCasualty != null && casualtyHexes.includes(label)) {
		act("replace", { index: selectedCasualty, hex: label })
		return
	}
	if (selectedPara && paraHexes.includes(label)) {
		act("drop", { asset: selectedPara, hex: label })
		return
	}

	if (view.resolving) {
		const battle = (view.battles || []).find(item => !item.done && item.targets.includes(label))
		if (battle) {
			act("resolve_battle", { target: label })
			return
		}
	}

	if (view.actions && view.actions.plan_attack) {
		const enemy = view.units.find(unit => unit.label === label && unit.side && unit.side !== sideOfPlayer())
		if (enemy) {
			onUnitClick(enemy)
			return
		}
	}

	if (selectedUnit && unitInfo) {
		if ((unitInfo.rail || []).includes(label)) {
			act("move", { unit: selectedUnit, hex: label, kind: "rail" })
			return
		}
		if ((unitInfo.reachable || []).includes(label)) {
			act("move", { unit: selectedUnit, hex: label })
			return
		}
		const sea = (unitInfo.sea || []).find(item => item.label === label)
		if (sea) {
			act("sea_move", { unit: selectedUnit, hex: label })
			return
		}
		const invasion = (unitInfo.invasion || []).find(item => item.label === label)
		if (invasion) {
			act("sea_move", { unit: selectedUnit, hex: label, invasion: true })
			return
		}
	}

	const units = view.units.filter(unit => unit.label === label)
	const own = units.filter(unit => unit.side === sideOfPlayer())
	if (own.length) selectUnit(own[own.length - 1].id)
	else {
		selectedUnit = null
		unitInfo = null
		renderUnits()
		renderHighlights()
		renderHexStatus(tile)
		renderPhaseActions()
	}
}

// ---------------------------------------------------------------- 回调

function on_reply(q, reply) {
	if (q === "unit") {
		unitInfo = reply
		renderHighlights()
	} else if (q === "deploy") {
		deployHexes = (reply && reply.hexes) || []
		renderHighlights()
	} else if (q === "replacement") {
		casualtyHexes = (reply && reply.hexes) || []
		renderHighlights()
	} else if (q === "drop") {
		paraHexes = (reply && reply.hexes) || []
		renderHighlights()
	}
}

function on_update() {
	if (!mapData) return
	if (!ui.map) cacheUi()
	if (!ui.hex_layer) renderMap()
	renderUnits()
	renderPhases()
	renderHud()
	renderPhaseActions()
	renderHeaderActions()
	renderChoiceDialog()
	renderRailControl()
	renderHighlights()
	if (!view) return
	if (view.units.every(unit => unit.id !== selectedUnit)) {
		selectedUnit = null
		unitInfo = null
	}
	if (!view.pending_deployment || !view.pending_deployment.some(item => item.asset === selectedDeploy)) {
		selectedDeploy = null
		deployHexes = []
	}
	if (!view.replacement || !(view.replacement.candidates || []).some(item => item.index === selectedCasualty)) {
		selectedCasualty = null
		casualtyHexes = []
	}
	if (!(view.airborne_reserve || []).includes(selectedPara)) {
		selectedPara = null
		paraHexes = []
	}
	if (selectedUnit) {
		const unit = view.units.find(item => item.id === selectedUnit)
		if (unit) {
			const tile = mapData && mapData.tiles.find(item => item.label === unit.label)
			renderHexStatus(tile || { label: unit.label, terrain: "" })
			if (typeof send_query === "function") send_query("unit", { unit: selectedUnit })
		}
	}
}

function on_log(text, ix) {
	const div = document.createElement("div")
	if (typeof text !== "string") text = String(text)
	if (text.startsWith(">")) {
		text = text.substring(1).trimStart()
		div.classList.add("i")
	}
	if (text.startsWith("*")) {
		text = text.substring(1)
		div.classList.add("bold")
	}
	if (text.startsWith("!")) {
		text = "❗ " + text.substring(1)
		div.classList.add("alert")
	} else if (text.startsWith("#ax")) {
		text = text.substring(4)
		div.classList.add("h4", "axis")
		logGroup = "axis"
	} else if (text.startsWith("#sv")) {
		text = text.substring(4)
		div.classList.add("h4", "soviet")
		logGroup = "soviet"
	} else if (text.startsWith(".h1")) {
		text = text.substring(4)
		div.classList.add("h1")
		logGroup = null
	} else if (text.startsWith(".h2")) {
		text = text.substring(4)
		div.classList.add("h2")
		logGroup = null
	} else if (text.startsWith(".h3ax")) {
		text = text.substring(6)
		div.classList.add("h3", "axis")
		logGroup = "axis"
	} else if (text.startsWith(".h3sv")) {
		text = text.substring(6)
		div.classList.add("h3", "soviet")
		logGroup = "soviet"
	} else if (text.startsWith(".h3")) {
		text = text.substring(4)
		div.classList.add("h3")
	} else if (text === "") {
		logGroup = null
	}
	if (logGroup) div.classList.add("group", logGroup)
	div.textContent = text
	return div
}
