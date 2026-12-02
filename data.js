"use strict"

// 静态数据索引与派生规则（照抄电子版 Terrain / Piece / Reinforcements 的数据侧逻辑）。
// 纯数据 + 纯函数，浏览器端可 require（整局重放）。

const DATA = require("./root-data.js")
const H = require("./hex.js")

const GEOMETRY = DATA.geometry
const TILES = DATA.map.tiles
const TILE_BY_LABEL = new Map(TILES.map(tile => [tile.label, tile]))
const RAIL = new Map()
for (const edge of DATA.map.rail) {
	if (!RAIL.has(edge.a)) RAIL.set(edge.a, [])
	if (!RAIL.has(edge.b)) RAIL.set(edge.b, [])
	RAIL.get(edge.a).push(edge.b)
	RAIL.get(edge.b).push(edge.a)
}
const CLOSED = new Set(DATA.map.closed.map(edge => H.pairKey(edge.a, edge.b)))
const ZONES = DATA.zones
const SETUP = DATA.setup
const COUNTERS = DATA.counters
const COUNTER_INDEX = DATA.counterIndex
const COUNTER_IMAGES = DATA.counterImages
const ARRIVALS_TEXT = DATA.arrivalsText

// ---------------------------------------------------------------- 单位派生

// 阵营：与 TurnProgress.Side 一致
function sideOf(asset) {
	switch (asset.split("/")[0]) {
	case "德国":
	case "芬兰":
	case "罗马尼亚":
	case "匈牙利":
	case "意大利":
		return "德方"
	case "苏联":
	case "工人":
		return "苏方"
	default:
		return ""
	}
}

function unitName(asset) {
	const file = asset.split("/")[1] || asset
	return file.replace(/\.svg$/, "")
}

// 家族名：文件名 "(" 之前，例如 ge_108(1ss) → ge_108
function family(asset) {
	return unitName(asset).split("(")[0]
}

// Piece.CombatFactor
function combatFactor(asset) {
	const name = unitName(asset)
	switch (name) {
	case "wk_moscow": return 3
	case "wk_kiev":
	case "wk_leningrad":
	case "wk_kharkov":
	case "wk_stalino": return 2
	case "ge_agn":
	case "ge_agc":
	case "ge_ags":
	case "ru_stavka": return 1
	default: {
		const start = name.indexOf("_") + 1
		let end = name.indexOf("(")
		if (end < 0) end = name.length
		if (!name.startsWith("wk_")) end--
		if (start <= 0 || end <= start) return 0
		const value = parseInt(name.slice(start, end), 10)
		return Number.isFinite(value) ? value : 0
	}
	}
}

// 移动力基础值：家族名最后一位数字（ge_34 → 4，ru_35 → 5）
function movementBase(asset) {
	const name = family(asset)
	const ch = name[name.length - 1]
	if (ch < "0" || ch > "9") return 0
	return ch.charCodeAt(0) - 48
}

// OpeningSetup.StackWeight
function stackWeight(asset) {
	const name = unitName(asset)
	const paren = name.indexOf("(")
	if (paren < 0 || asset.startsWith("工人/") || name === "ge_27(ss)") return 0
	if (!asset.startsWith("苏联/")) return 2
	switch (name.slice(0, paren)) {
	case "ru_12":
	case "ru_23":
	case "ru_25":
	case "ru_27":
	case "ru_35":
	case "ru_37":
	case "ru_47":
	case "ru_57":
		return 2
	default:
		return 3
	}
}

// Movement.IsGermanArmor
function isGermanArmor(asset) {
	if (!asset.startsWith("德国/")) return false
	return ["ge_67", "ge_77", "ge_78", "ge_87", "ge_98", "ge_108"].includes(family(asset))
}

// Movement.Mountain
function isMountainUnit(asset) {
	const name = family(asset)
	switch (name) {
	case "ge_25":
	case "ge_35":
	case "ge_45":
	case "ge_55":
		return true
	case "rum_35":
		return true
	default:
		return false
	}
}

// Movement.Infantry
function isInfantryUnit(asset) {
	if (isMountainUnit(asset)) return true
	const name = family(asset)
	return [
		"ge_23", "ge_24", "ge_34", "ge_44", "ge_54",
		"fi_23", "fi_34", "fi_43",
		"rum_22", "rum_24", "rum_34",
		"it_23", "it_24",
		"hu_22", "hu_33",
		"ru_12", "ru_33", "ru_43", "ru_53", "ru_63", "ru_74", "ru_84",
	].includes(name)
}

// 第二次行动仍可机动的部队（Movement.Allowance 的 IL_0175 / IL_01e3 分支）
function isMobileSecondAction(asset) {
	if (isGermanArmor(asset)) return true
	const name = family(asset)
	switch (name) {
	case "ge_36":
	case "ge_46":
	case "ge_56":
		return true
	case "ge_27":
		return true
	case "hu_46":
	case "rum_46":
	case "rum_26":
	case "ru_25":
	case "ru_35":
	case "ru_65":
		return true
	default:
		return unitName(asset).includes("gd)")
	}
}

function isCavalryLike(asset) {
	const name = family(asset)
	switch (name) {
	case "hu_46":
	case "rum_46":
	case "rum_26":
	case "ru_25":
	case "ru_35":
	case "ru_65":
		return true
	default:
		return unitName(asset).includes("gd)")
	}
}

// ---------------------------------------------------------------- 地形派生

function tileOf(labelOrHex) {
	const label = typeof labelOrHex === "string" ? labelOrHex : H.label(labelOrHex.q, labelOrHex.r)
	return TILE_BY_LABEL.get(label) || null
}

function terrainText(labelOrHex) {
	const tile = tileOf(labelOrHex)
	return tile ? tile.terrain : ""
}

function isWater(labelOrHex) {
	return terrainText(labelOrHex) === "水域"
}

function isCity(labelOrHex) {
	const text = terrainText(labelOrHex)
	return text.includes("大城市") || text.includes("小城市")
}

function isObjective(labelOrHex) {
	return isCity(labelOrHex) || terrainText(labelOrHex).includes("油田")
}

function hasRail(labelOrHex) {
	return terrainText(labelOrHex).includes("铁路")
}

function cityName(labelOrHex) {
	const m = /[大小]城市（([^）]+)）/.exec(terrainText(labelOrHex))
	return m ? m[1] : ""
}

function railNeighbors(label) {
	return RAIL.get(label) || []
}

function isEdgeClosed(a, b) {
	return CLOSED.has(H.pairKey(typeof a === "string" ? a : H.label(a.q, a.r), typeof b === "string" ? b : H.label(b.q, b.r)))
}

// ---------------------------------------------------------------- 苏联领土 / 铁路初始归属

const FINLAND = new Set()
const ROMANIA = new Set()
const ZONE_MAX_ROW = new Map()

for (const zone of ZONES) {
	if (zone.name === "芬兰") for (const h of zone.allowed) FINLAND.add(h)
	if (zone.name === "罗马尼亚") for (const h of zone.allowed) ROMANIA.add(h)
	if (zone.name.endsWith("军区")) {
		for (const h of zone.allowed) {
			const hex = H.fromLabel(h)
			if (!hex) continue
			const current = ZONE_MAX_ROW.get(hex.q)
			if (current == null || current < hex.r) ZONE_MAX_ROW.set(hex.q, hex.r)
		}
	}
}

const SOVIET_TERRITORY = new Set()
const INITIAL_RAIL_OWNER = new Map()
for (const tile of TILES) {
	const hex = { q: tile.q, r: tile.r }
	const isAxisLand =
		FINLAND.has(tile.label) ||
		ROMANIA.has(tile.label) ||
		(ZONE_MAX_ROW.has(hex.q) && hex.r > ZONE_MAX_ROW.get(hex.q)) ||
		(hex.q < 4 && hex.r >= 19)
	if (!isAxisLand && tile.terrain !== "水域") SOVIET_TERRITORY.add(tile.label)
	if (tile.terrain.includes("铁路")) INITIAL_RAIL_OWNER.set(tile.label, isAxisLand ? "德方" : "苏方")
}

// 匈牙利区（Terrain.Hungary 硬编码）
const HUNGARY = new Set("Q30 Q31 R29 R30 R31 R32 S28 S29 S30 S31 T28 T29 T30 T31 T32 U28 U29 U30 U31 V28 V29 V30 W28 W29 X28 X29 Y28".split(" "))

// ---------------------------------------------------------------- 海运格集（SeaMovement 硬编码）

const BALTIC = new Set("A15 A21 A24 A26 A30 B11 B12 B13 B14 B15 B23 B24 B30 C10 C28 C29 D13 D14 D15 D16 D28 E10 E11 E12 E15 E18 E19 E25 E26 E27 F16 F17 F18 F20 F25 G20 H22 H23 H24 H25".split(" "))
const BLACK = new Set("DD23 DD24 DD25 EE22 EE26 EE27 FF20 FF21 FF22 FF23 FF28 GG19 GG21 GG28 GG30 GG31 HH15 HH16 HH17 HH18 HH19 HH21 HH22 HH23 HH32 II14 II20 II22 II31 JJ15 JJ16 JJ17 JJ21 JJ22 JJ23 KK16 KK17 KK18 KK19 KK20 LL19 MM18 NN18 OO17 PP17 QQ16".split(" "))
const PORTS = new Set("B14 D15 E10 F17 H23 DD24 II14 JJ23".split(" "))
const BLACK_PORTS = ["DD24", "II14", "JJ23"]

// 初始城市归属：FillMissingCityOwners 的默认方
const AXIS_DEFAULT_CITIES = new Set(["B14", "E31", "H23", "H29", "K30", "L26", "BB31", "AA29"])

function labelOf(hex) {
	return H.label(hex.q, hex.r)
}

module.exports = {
	DATA,
	GEOMETRY,
	TILES,
	TILE_BY_LABEL,
	RAIL,
	CLOSED,
	ZONES,
	SETUP,
	COUNTERS,
	COUNTER_INDEX,
	COUNTER_IMAGES,
	ARRIVALS_TEXT,
	FINLAND,
	ROMANIA,
	SOVIET_TERRITORY,
	INITIAL_RAIL_OWNER,
	HUNGARY,
	BALTIC,
	BLACK,
	PORTS,
	BLACK_PORTS,
	AXIS_DEFAULT_CITIES,
	sideOf,
	unitName,
	family,
	combatFactor,
	movementBase,
	stackWeight,
	isGermanArmor,
	isMountainUnit,
	isInfantryUnit,
	isMobileSecondAction,
	isCavalryLike,
	tileOf,
	terrainText,
	isWater,
	isCity,
	isObjective,
	hasRail,
	cityName,
	railNeighbors,
	isEdgeClosed,
	labelOf,
}
