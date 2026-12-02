"use strict"

// 增援、补充、投降、游击队、换装/撤离、超堆叠（Reinforcements 的移植）。

const H = require("./hex.js")
const D = require("./data.js")
const S = require("./state.js")

const PARTISAN = "苏军游击队/partisan.svg"
const FIRST_AXIS = "德军第一次行动 · 增援（1）"
const FIRST_RUSSIAN = "苏军第一次行动 · 增援（1）"
const PARTISAN_PHASE = "苏军第二次行动 · 部署游击队"
const AXIS_REPLACEMENT_PHASE = "德军第一次行动 · 补充（每年）"

// ---------------------------------------------------------------- 增援序列解析（Reinforcements.Read）

function parseArrivals(text) {
	const calendar = new Map()
	let year = 0
	let month = 0
	let soviet = false
	let special = false
	let list = null

	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim()
		if (line === "苏联：" || line === "轴心：") {
			soviet = line === "苏联："
			special = false
			list = null
			continue
		}
		if (line.startsWith("特殊增援")) special = true
		if (special || !line) continue
		let m = /^(\d{4})年$/.exec(line)
		if (m) {
			year = parseInt(m[1], 10)
			continue
		}
		m = /^(\d+)-\d+月$/.exec(line)
		if (m) {
			month = parseInt(m[1], 10)
			continue
		}
		if (line === "第一轮次" || line === "第二轮次") {
			const phase = (soviet ? "苏军" : "德军") + (line === "第一轮次" ? "第一次行动 · 增援（1）" : "第二次行动 · 增援（2）")
			list = []
			calendar.set(year + "/" + month + "/" + phase, list)
			continue
		}
		if (!list) continue
		const row = /^(\w+_\d+\(\w+\)|游击队)(?:x(\d+))?(?:\s*-\s*(.*))?$/.exec(line)
		if (!row) continue
		let name = row[1]
		const detail = row[3] || ""
		// 电子版增援表勘误
		if (name === "ru_53(37)") name = "ru_43(37)"
		if (name === "ge_46(43)") name = "ge_56(43)"
		let asset = null
		if (name === "游击队") asset = PARTISAN
		else asset = D.COUNTERS.find(key => key.endsWith("/" + name + ".svg")) || null
		if (!asset) throw new Error("增援序列找不到棋子：" + name)
		const city = /（([A-Z]+)(\d+)）/.exec(detail)
		list.push({
			asset,
			count: row[2] ? parseInt(row[2], 10) : 1,
			city: city ? city[1] + String(parseInt(city[2], 10)).padStart(2, "0") : null,
			exchange: detail.startsWith("替换") ? (detail.includes("5-4") ? "ge_54(" : "ge_44(") : null,
		})
	}
	return calendar
}

const CALENDAR = parseArrivals(D.ARRIVALS_TEXT)

// ---------------------------------------------------------------- 入场区

function eastHexes() {
	return D.TILES.filter(tile => tile.r === 0 && tile.terrain !== "水域").map(tile => tile.label)
}

function westHexes() {
	return D.TILES.filter(tile => tile.r === 30 + (tile.q & 1) && tile.terrain !== "水域").map(tile => tile.label)
}

const EAST = eastHexes()
const WEST = westHexes()

function owned(state, hex, side) {
	return state.cityOwners[hex] === side
}

function entryZone(state, asset, city) {
	if (asset.startsWith("工人/")) {
		return { zone: "友方城市（优先无工人）", allowed: D.TILES.filter(tile => D.isCity(tile.label)).map(tile => tile.label) }
	}
	const soviet = D.sideOf(asset) === "苏方"
	const enemyOwned = city != null && owned(state, city, soviet ? "德方" : "苏方")
	if (city != null && !enemyOwned)
		return { zone: city, allowed: [city] }
	return { zone: soviet ? "东侧（顶部）" : "西侧（底部）", allowed: soviet ? EAST.slice() : WEST.slice() }
}

// ---------------------------------------------------------------- 特别增援（Observe）

function near(state, hexLabel, range, side) {
	const target = H.fromLabel(hexLabel)
	if (!target) return false
	return state.pieces.some(piece => D.sideOf(piece.asset) === side && H.distance(piece, target) <= range)
}

function trigger(state, label, soviet, ids, names) {
	if (state.triggeredEvents.includes(label)) return
	state.triggeredEvents.push(label)
	const allowed = ids.split(" ").map(id => H.fromLabel(id)).filter(Boolean)
	const labels = allowed.map(hex => H.label(hex.q, hex.r))
	if (ids === "BB31" || ids === "L26") labels.push(...WEST)
	const round = state.round + 1
	for (const name of names) {
		const asset = D.COUNTERS.find(key => key.endsWith("/" + name + ".svg"))
		if (!asset) throw new Error("特别增援找不到棋子：" + name)
		state.arrivals.push({
			round,
			phase: soviet ? FIRST_RUSSIAN : FIRST_AXIS,
			unit: { asset, zone: label + "特别增援", allowed: labels },
		})
	}
	S.log(state, "> " + label + "特别增援将在第 " + round + " 回合首次增援阶段入场。")
}

function observe(state) {
	if (state.winner || state.guidedSetup || state.phase === "布置") return
	if (owned(state, "B14", "苏方"))
		trigger(state, "赫尔辛基", true, "A14 A05", ["ru_33(14)"])
	if (owned(state, "C01", "德方"))
		trigger(state, "阿尔汉格尔斯克", false, "A14 A05", ["ge_35(36)", "ge_35(dietl)"])
	if (state.year >= 1944 && near(state, "L26", 2, "苏方"))
		trigger(state, "华沙", false, "L26", ["ge_78(hg)", "ge_67(4ss)"])
	if (state.year >= 1943 && near(state, "BB31", 5, "苏方") && !state.triggeredEvents.includes("布加勒斯特")) {
		const names = ["ge_25(15)", "ge_45(21)"]
		if (state.year >= 1944) names.push("ge_25(91)", "ge_25(97)", "ge_55(5ss)")
		trigger(state, "布加勒斯特", false, "BB31", names)
	}
}

// ---------------------------------------------------------------- 投降

function surrender(state, country) {
	const text = country + "投降"
	if (state.triggeredEvents.includes(text)) return
	state.triggeredEvents.push(text)
	const prefix = country + "/"
	for (const piece of state.pieces)
		if (piece.asset.startsWith(prefix)) state.surrendered.push(piece.asset)
	for (const item of state.pendingDeployment)
		if (item.asset.startsWith(prefix)) state.surrendered.push(item.asset)
	const removed = state.pieces.filter(piece => piece.asset.startsWith(prefix)).length
	state.pieces = state.pieces.filter(piece => !piece.asset.startsWith(prefix))
	state.pendingDeployment = state.pendingDeployment.filter(item => !item.asset.startsWith(prefix))
	state.arrivals = state.arrivals.filter(arrival => !arrival.unit.asset.startsWith(prefix))
	S.log(state, "!" + text + "，移除 " + removed + " 枚在场棋子。")
}

function hasSurrendered(state, asset) {
	return state.triggeredEvents.includes(asset.split("/")[0] + "投降")
}

function checkSurrenders(state) {
	const sovietInHungary = state.pieces.filter(piece =>
		D.sideOf(piece.asset) === "苏方" && D.HUNGARY.has(H.label(piece.q, piece.r))).length
	if (sovietInHungary >= 5) surrender(state, "匈牙利")
	if (owned(state, "BB31", "苏方")) surrender(state, "罗马尼亚")
	if (owned(state, "B14", "苏方")) surrender(state, "芬兰")
}

// ---------------------------------------------------------------- 换装 / 撤离候选

function candidates(state) {
	if (!state.reinforcementChoices.length) return []
	const action = state.reinforcementChoices[0]
	const german = state.pieces.filter(piece => piece.asset.startsWith("德国/"))
	if (action.startsWith("换装|")) {
		const prefix = action.split("|")[1]
		return german.filter(piece => piece.asset.startsWith("德国/" + prefix))
	}
	if (action === "永久撤离")
		return german.filter(piece => piece.asset.includes("(") && !piece.asset.endsWith("ge_27(ss).svg"))
	const armor = german.filter(piece => D.isGermanArmor(piece.asset))
	if (!armor.some(piece => piece.asset.includes("ss)"))) return armor
	return armor.filter(piece => piece.asset.includes("ss)"))
}

function skipUnavailableChoices(state) {
	while (state.reinforcementChoices.length && candidates(state).length === 0) {
		S.log(state, "> " + state.reinforcementChoices[0] + "：场上没有符合条件的单位。")
		state.reinforcementChoices.shift()
	}
}

function choose(state, piece) {
	if (!candidates(state).some(other => other.id === piece.id)) return false
	const action = state.reinforcementChoices.shift()
	S.log(state, "> " + H.label(piece.q, piece.r) + " " + D.unitName(piece.asset) + " " + action)
	if (action.startsWith("换装|")) {
		piece.asset = action.split("|")[2]
	} else {
		if (action === "撤离装甲军") state.withdrawnArmor.push(piece.asset)
		state.pieces.splice(state.pieces.indexOf(piece), 1)
	}
	skipUnavailableChoices(state)
	return true
}

// ---------------------------------------------------------------- 补充

function workerReplacement(state) {
	const value = state.pieces
		.filter(piece => piece.asset.startsWith("工人/"))
		.reduce((sum, piece) => sum + D.combatFactor(piece.asset), 0)
	if (state.year <= 1943 && (state.year !== 1943 || require("./phase.js").currentPeriod(state) < 3))
		return value
	return 2 * value
}

function axisClass(asset) {
	const category = asset.split("/")[0]
	switch (category) {
	case "芬兰":
	case "匈牙利":
	case "意大利":
	case "罗马尼亚":
		return category
	default:
		if (category !== "德国") return null
		if (asset.endsWith("ss).svg")) return "党卫军"
		if (asset.startsWith("德国/ge_ag")) return "集团军群总部"
		if (D.isGermanArmor(asset)) return "装甲"
		switch (D.family(asset)) {
		case "ge_36":
		case "ge_46":
		case "ge_56":
			return "装甲掷弹兵"
		case "ge_25":
		case "ge_35":
		case "ge_45":
		case "ge_55":
			return "山地"
		case "ge_34":
			return "3-4 步兵"
		case "ge_44":
			return "4-4 步兵"
		case "ge_54":
			return "5-4 步兵"
		default:
			return null
		}
	}
}

function axisReplacement(state) {
	if (state.year < 1942 || state.year > 1944 || state.weather !== "晴朗") return
	const marker = state.year + " 年轴心补员"
	if (state.triggeredEvents.includes(marker)) return
	const period = require("./phase.js").currentPeriod(state)
	if (period > 3) return
	if (period === 3 && state.lastPeriod === 2 && state.lastWeather === "晴朗") return
	state.triggeredEvents.push(marker)
	if (state.replacementWindows.some(window => window.round === state.round && window.phase === state.phase)) return

	const pool = new Map()
	for (const asset of state.casualties) {
		if (hasSurrendered(state, asset)) continue
		const type = axisClass(asset)
		if (!type) continue
		pool.set(type, (pool.get(type) || 0) + 1)
	}
	const quotas = {}
	let overflow = 0
	const order = ["党卫军", "集团军群总部", "装甲", "装甲掷弹兵", "4-4 步兵", "5-4 步兵", "山地", "芬兰", "匈牙利", "意大利", "罗马尼亚"]
	for (const type of order) {
		const value = pool.get(type) || 0
		let cap
		switch (type) {
		case "党卫军":
		case "集团军群总部":
			cap = value
			break
		case "装甲":
			cap = ["QQ07", "PP13", "AA29"].filter(hex => owned(state, hex, "德方")).length
			break
		default:
			cap = 1
		}
		quotas[type] = Math.min(value, cap)
		switch (type) {
		case "装甲":
		case "装甲掷弹兵":
		case "4-4 步兵":
		case "5-4 步兵":
		case "山地":
			overflow += cap - quotas[type]
			break
		}
	}
	quotas["3-4 步兵"] = Math.min(pool.get("3-4 步兵") || 0, 1 + overflow)
	const limit = Object.values(quotas).reduce((sum, value) => sum + value, 0)
	state.replacementWindows.push({
		standardRussian: false,
		round: state.round,
		phase: state.phase,
		limit,
		allowed: WEST.slice(),
		axisQuotas: quotas,
	})
	S.log(state, "> " + marker + "：首次晴朗行动，伤亡池可重建 " + limit + " 枚。")
}

function axisReplacementCells(state, window, asset) {
	const fixed = asset.split("/")[0]
	const hex = fixed === "匈牙利" ? "T31" : fixed === "罗马尼亚" ? "BB31" : fixed === "芬兰" ? "B14" : null
	if (hex == null) return window.allowed
	if (D.isCity(hex) && !owned(state, hex, "德方")) return []
	return [hex]
}

function sovietReplacementTotal(state) {
	const window = state.replacementWindows.find(item => item.round === state.round && item.phase === "苏军第一次行动 · 补充")
	if (window) return String(window.limit)
	const bonus = state.year >= 1942 && state.year < 1945 && owned(state, "C01", "苏方")
	return workerReplacement(state) + (bonus ? " + 1D6" : "")
}

function russianReplacement(state) {
	if (state.replacementWindows.some(window => window.round === state.round && window.phase === state.phase)) return
	const base = workerReplacement(state)
	const bonus = state.year >= 1942 && state.year < 1945 && owned(state, "C01", "苏方") ? S.die(state) : 0
	const costs = {}
	for (const asset of D.COUNTERS) {
		if (!asset.startsWith("苏联/")) continue
		const m = /_(\d+)\d\(/.exec(asset)
		costs[asset] = m ? parseInt(m[1], 10) : 1
	}
	state.replacementWindows.push({
		standardRussian: true,
		round: state.round,
		phase: state.phase,
		limit: base + bonus,
		allowed: EAST.slice(),
		costs,
	})
	S.log(state, "> 苏军补员：工人 " + base + "，阿尔汉格尔 " + bonus + "。")
}

// 补充窗口的可用格（ReplacementCells）
function replacementCells(state, window, asset) {
	if (window.axisQuotas != null) {
		const type = axisClass(asset)
		if (type != null && (window.axisQuotas[type] || 0) > state.rebuiltThisPhase.filter(key => axisClass(key) === type).length)
			return axisReplacementCells(state, window, asset)
		return []
	}
	if (window.standardRussian) {
		if (!asset.startsWith("苏联/") || asset.includes("/ru_12(")) return []
		const type = rebuildLimit(asset)
		if (type != null && state.rebuiltThisPhase.some(key => rebuildLimit(key) === type)) return []
	}
	const cells = []
	for (const label of window.allowed) {
		if (D.isWater(label)) continue
		cells.push(label)
	}
	// 苏联单位也可放在有工人的城市（每城每阶段一次）
	const workerCities = Object.entries(state.cityOwners)
		.filter(([label, owner]) => owner === "苏方" && D.isCity(label))
		.map(([label]) => label)
		.filter(label => !state.workerCitiesUsed.includes(label))
	for (const label of workerCities) if (!cells.includes(label)) cells.push(label)
	return cells
}

function rebuildLimit(asset) {
	if (/\/ru_(25|35|65|86|107)\(/.test(asset)) return "装甲"
	if (!asset.includes("gd)")) return null
	return "近卫步骑兵"
}

function eligibleCasualty(state, index, window) {
	const asset = state.casualties[index]
	if (!asset) return false
	if (window.axisQuotas != null) {
		const type = axisClass(asset)
		if (type != null && (window.axisQuotas[type] || 0) > state.rebuiltThisPhase.filter(key => axisClass(key) === type).length)
			return axisReplacementCells(state, window, asset).length > 0
		return false
	}
	const side = state.phase.startsWith("苏军") ? "苏方" : "德方"
	if (window.standardRussian) {
		if (!asset.startsWith("苏联/") || asset.includes("/ru_12(")) return false
		const type = rebuildLimit(asset)
		if (type != null && state.rebuiltThisPhase.some(key => rebuildLimit(key) === type)) return false
	}
	return D.sideOf(asset) === side && (window.costs ? window.costs[asset] || 1 : 1) <= window.limit - state.replacementSpent
}

function replaceAt(state, window, casualtyIndex, hex) {
	const asset = state.casualties[casualtyIndex]
	if (!asset) return false
	const cost = window.costs ? window.costs[asset] || 1 : 1
	if (cost > window.limit - state.replacementSpent) return false
	const allowed = replacementCells(state, window, asset)
	if (!allowed.includes(hex)) return false
	state.casualties.splice(casualtyIndex, 1)
	state.replacementSpent += cost
	state.rebuiltThisPhase.push(asset)
	if (D.isCity(hex) && state.cityOwners[hex] === "苏方" && state.phase.startsWith("苏军"))
		state.workerCitiesUsed.push(hex)
	const piece = S.newPiece(state, asset, H.fromLabel(hex).q, H.fromLabel(hex).r)
	if (state.phase === "德军第一次行动 · 补充（每年）" || state.phase === "苏军第一次行动 · 补充")
		piece.freeRailRound = state.round
	state.pieces.push(piece)
	require("./phase.js").capture(state, piece)
	S.log(state, "> " + hex + " 补充 " + D.unitName(asset) + "（成本 " + cost + "）")
	return true
}

// ---------------------------------------------------------------- 游击队

function partisanCells(state) {
	const move = require("./move.js")
	const zones = move.enemyZones(state, "苏方")
	const ss = state.pieces.filter(piece => piece.asset.startsWith("德国/") && piece.asset.includes("ss)"))
	const occupied = new Set(state.pieces.filter(piece => D.sideOf(piece.asset) === "德方").map(piece => H.label(piece.q, piece.r)))
	const result = []
	for (const label of D.SOVIET_TERRITORY) {
		if (!D.isCity(label) && !D.hasRail(label)) continue
		const hex = H.fromLabel(label)
		if (!hex) continue
		if (zones.has(H.key(hex.q, hex.r))) continue
		if (occupied.has(label)) continue
		if (ss.some(piece => H.distance(piece, hex) <= 5)) continue
		result.push(label)
	}
	return result
}

// ---------------------------------------------------------------- 总入口（Reinforcements.Enter）

function reserveParatroops(state) {
	if (!state.phase.includes(" · 增援（")) return
	for (const item of state.pendingDeployment.filter(item => item.asset.startsWith("苏联/ru_12("))) {
		state.airborneReserve.push(item.asset)
		state.pendingDeployment.splice(state.pendingDeployment.indexOf(item), 1)
		S.log(state, "> " + D.unitName(item.asset) + " 进入伞兵预备队。")
	}
}

function enter(state) {
	if (state.winner) return
	observe(state)
	if (state.guidedSetup) return
	if (state.phase === AXIS_REPLACEMENT_PHASE) axisReplacement(state)

	const key = state.round + "/" + state.phase
	if (state.arrivalPhaseProcessed === key) {
		reserveParatroops(state)
		return
	}
	const first = state.arrivalPhaseProcessed == null
	state.arrivalPhaseProcessed = key
	const marker = require("./phase.js").currentPeriod(state) * 2 - 1
	if (first) {
		const sovietPhase = state.phase.startsWith("苏军") && !state.phase.includes(" · 补充") && state.phase !== FIRST_RUSSIAN
		const sovietSecond = state.phase.startsWith("苏军第二次") && !state.phase.includes(" · 增援")
		if (state.year > 1941 || (marker === 11 && (sovietSecond || state.phase === "回合结束")))
			state.partisanStrength = 3
		else if (marker === 11 || (marker === 9 && (sovietPhase || state.phase === "回合结束")))
			state.partisanStrength = 1
	}

	if (state.phase === "苏军第一次行动 · 补充") russianReplacement(state)

	if (state.phase === PARTISAN_PHASE) {
		if (state.partisanStrength <= 0) return
		state.pieces = state.pieces.filter(piece => piece.asset !== PARTISAN)
		const cells = partisanCells(state)
		if (cells.length) {
			for (let i = 0; i < state.partisanStrength; i++)
				state.pendingDeployment.push({ asset: PARTISAN, zone: "部署游击队", allowed: cells.slice() })
		}
		return
	}
	if (!state.phase.includes(" · 增援（")) return

	const entries = CALENDAR.get(state.year + "/" + marker + "/" + state.phase)
	if (entries) {
		for (const row of entries) {
			if (hasSurrendered(state, row.asset)) continue
			if (row.asset === PARTISAN) {
				state.partisanStrength = Math.min(3, state.partisanStrength + row.count)
				S.log(state, "> 游击队可用数量 " + state.partisanStrength + "，在本回合部署游击队阶段入场。")
				continue
			}
			if (row.exchange != null) {
				state.reinforcementChoices.push("换装|" + row.exchange + "|" + row.asset)
				continue
			}
			let existing = state.arrivals.filter(arrival => arrival.round === state.round && arrival.phase === state.phase && arrival.unit.asset === row.asset).length
				+ state.pendingDeployment.filter(item => item.asset === row.asset).length
			if (first) {
				existing += state.pieces.filter(piece => piece.asset === row.asset).length
					+ state.casualties.filter(asset => asset === row.asset).length
			}
			for (let i = existing; i < row.count; i++)
				state.pendingDeployment.push({ asset: row.asset, ...entryZone(state, row.asset, row.city) })
		}
	}

	if (state.phase === FIRST_AXIS) {
		if (state.year === 1943 && marker === 9) surrender(state, "意大利")
		if (state.year === 1944 && marker === 5) state.reinforcementChoices.push("撤离装甲军", "撤离装甲军")
		if ((state.year > 1944 || (state.year === 1944 && marker >= 9)) && !owned(state, "E10", "德方"))
			surrender(state, "芬兰")
		if (state.year === 1945 && marker === 1) {
			for (const asset of state.withdrawnArmor) {
				const zone = entryZone(state, asset, null)
				state.pendingDeployment.push({ asset, ...zone })
			}
			state.withdrawnArmor = []
		}
		if (state.year === 1945 && (marker === 3 || marker === 5)) state.reinforcementChoices.push("永久撤离")
	}

	for (const arrival of [...state.arrivals]) {
		if (arrival.round !== state.round || arrival.phase !== state.phase) continue
		if (!hasSurrendered(state, arrival.unit.asset)) state.pendingDeployment.push(arrival.unit)
		state.arrivals.splice(state.arrivals.indexOf(arrival), 1)
	}
	reserveParatroops(state)
	skipUnavailableChoices(state)
}

// 部署阶段结束时仍无法入场的待部署 → 顺延到下一次增援
function holdBlocked(state) {
	const soviet = state.phase.startsWith("苏军")
	const second = state.phase.includes("第二次")
	for (const item of state.pendingDeployment) {
		if (item.asset === PARTISAN) continue
		const phase = (soviet ? "苏军" : "德军") + (second ? "第一次行动 · 增援（1）" : "第二次行动 · 增援（2）")
		const round = second ? state.round + 1 : state.round
		state.arrivals.push({ round, phase, unit: item })
		S.log(state, "> " + D.unitName(item.asset) + " 暂无合法入场格，保留至下次增援。")
	}
	state.pendingDeployment = []
}

// ---------------------------------------------------------------- 超堆叠

function overstacks(state, side) {
	const groups = new Map()
	for (const piece of state.pieces) {
		if (D.sideOf(piece.asset) !== side) continue
		const key = H.key(piece.q, piece.r)
		if (!groups.has(key)) groups.set(key, [])
		groups.get(key).push(piece)
	}
	const result = []
	for (const [key, group] of groups) {
		const weight = group.reduce((sum, piece) => sum + D.stackWeight(piece.asset), 0)
		if (weight > 6) result.push(H.fromLabel(key))
	}
	return result
}

function stackLoss(state, piece, side) {
	if (!state.choosingStackLosses) return false
	if (D.sideOf(piece.asset) !== side) return false
	if (!overstacks(state, side).some(hex => hex.q === piece.q && hex.r === piece.r)) return false
	if (D.stackWeight(piece.asset) === 0) return false
	state.pieces.splice(state.pieces.indexOf(piece), 1)
	state.casualties.push(piece.asset)
	S.log(state, "! " + H.label(piece.q, piece.r) + " 超堆叠，移除 " + D.unitName(piece.asset))
	if (!overstacks(state, side).length) state.choosingStackLosses = false
	return true
}

module.exports = {
	PARTISAN,
	FIRST_AXIS,
	FIRST_RUSSIAN,
	PARTISAN_PHASE,
	AXIS_REPLACEMENT_PHASE,
	EAST,
	WEST,
	parseArrivals,
	CALENDAR,
	entryZone,
	observe,
	surrender,
	hasSurrendered,
	checkSurrenders,
	candidates,
	choose,
	skipUnavailableChoices,
	workerReplacement,
	axisClass,
	axisReplacement,
	axisReplacementCells,
	sovietReplacementTotal,
	russianReplacement,
	replacementCells,
	rebuildLimit,
	eligibleCasualty,
	replaceAt,
	partisanCells,
	reserveParatroops,
	enter,
	holdBlocked,
	overstacks,
	stackLoss,
}
