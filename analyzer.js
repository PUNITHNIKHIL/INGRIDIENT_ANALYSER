/* Rule-based ingredient analysis — fully local, no API key required. */

const CONCERN_WEIGHT = { none: 0, low: 3, moderate: 8, high: 15 };

function splitIngredients(text) {
  return text
    .split(/,|\n|;/)
    .map(t => t.trim())
    .filter(t => t.length > 0);
}

function analyzeIngredients(productName, ingredientsText, nutrition, profile, verification) {
  verification = verification || { name_verified: false, ingredients_verified: false };
  const tokens = splitIngredients(ingredientsText);
  const matched = [];
  const unmatched = [];
  const seenKeys = new Set();

  for (const token of tokens) {
    const { key, entry } = lookupIngredient(token);
    if (!entry) {
      unmatched.push(token);
      continue;
    }
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    matched.push({
      name: token,
      canonical: key.replace(/_/g, " "),
      purpose: entry.purpose,
      category: entry.category,
      concern_level: entry.concern_level,
      concern_reason: entry.concern_reason,
      regulatory_notes: entry.regulatory,
      is_allergen: entry.allergen !== null,
      allergen_name: entry.allergen,
      vegan: entry.vegan,
      vegetarian: entry.vegetarian,
      flags: entry.flags,
    });
  }

  // --- score ---
  let score = 100;
  for (const ing of matched) score -= CONCERN_WEIGHT[ing.concern_level] || 0;

  const ultraMarkers = matched.filter(i => i.flags.includes("ultra_processed_marker")).length;
  let processingLevel, processingReason;
  if (ultraMarkers >= 3) {
    processingLevel = "ultra-processed";
    processingReason = `Contains ${ultraMarkers} markers typical of heavy processing (artificial colors, preservatives, or flavor enhancers).`;
    score -= 10;
  } else if (ultraMarkers >= 1) {
    processingLevel = "processed";
    processingReason = `Contains ${ultraMarkers} additive(s) associated with processed foods.`;
    score -= 4;
  } else {
    processingLevel = "minimally processed";
    processingReason = "No strong markers of heavy industrial processing detected among recognized ingredients.";
  }

  if (nutrition.sugar_g != null && nutrition.sugar_g > 15) score -= 10;
  if (nutrition.sodium_mg != null && nutrition.sodium_mg > 400) score -= 10;
  if (nutrition.saturated_fat_g != null && nutrition.saturated_fat_g > 5) score -= 8;

  score = Math.max(0, Math.min(100, score));

  let scoreExplanation;
  if (score >= 70) {
    scoreExplanation = "Few or no high-concern additives detected, and nutrition figures (if provided) are within moderate ranges.";
  } else if (score >= 40) {
    scoreExplanation = "Some ingredients or nutrition values may warrant moderation — check the breakdown below.";
  } else {
    scoreExplanation = "Multiple high-concern additives and/or nutrition values suggest this is best consumed occasionally.";
  }

  // --- allergens ---
  const allergenSet = new Set(matched.filter(i => i.allergen_name).map(i => i.allergen_name));
  for (const a of profile.allergies || []) {
    for (const ing of matched) {
      if (ing.canonical.includes(a.toLowerCase()) || ing.name.toLowerCase().includes(a.toLowerCase())) {
        allergenSet.add(a);
      }
    }
  }
  const allergens = Array.from(allergenSet).sort();

  // --- personalized suitability ---
  const suitability = [];
  const conditions = (profile.conditions && profile.conditions.length) ? profile.conditions : ["General adult population"];
  for (const cond of conditions) {
    const { status, reason } = evaluateCondition(cond, matched, nutrition);
    suitability.push({ group: cond, status, reason });
  }
  if (!profile.conditions || !profile.conditions.length) {
    suitability.length = 0;
    suitability.push(generalPopulationNote(matched));
  }

  const diet = profile.diet || "none";
  if (diet === "vegan" || diet === "vegetarian") {
    const { status, reason } = evaluateDiet(diet, matched);
    suitability.push({ group: diet[0].toUpperCase() + diet.slice(1) + " diet", status, reason });
  }

  for (const a of profile.allergies || []) {
    const hit = matched.some(ing => ing.canonical.includes(a.toLowerCase()) || ing.name.toLowerCase().includes(a.toLowerCase()));
    suitability.push({
      group: `Your allergy: ${a}`,
      status: hit ? "avoid" : "suitable",
      reason: `Ingredient list ${hit ? "appears to contain" : "does not appear to contain"} ${a} based on recognized ingredients.`,
    });
  }

  const alternatives = suggestAlternatives(matched, processingLevel);

  return {
    product_name: productName || "Unnamed product",
    name_verified: !!verification.name_verified,
    ingredients_verified: !!verification.ingredients_verified,
    ingredients: matched,
    unmatched,
    nutrition,
    allergens,
    processing_level: processingLevel,
    processing_reason: processingReason,
    health_score: score,
    health_score_explanation: scoreExplanation,
    personalized_suitability: suitability,
    healthier_alternatives: alternatives,
  };
}

function evaluateCondition(cond, matched, nutrition) {
  const flags = new Set();
  matched.forEach(ing => ing.flags.forEach(f => flags.add(f)));

  if (cond === "Diabetic") {
    const hasSugar = flags.has("sugar");
    const highSugar = nutrition.sugar_g != null && nutrition.sugar_g > 10;
    if (hasSugar || highSugar) return { status: "caution", reason: "Contains added sugar — monitor portion size and blood sugar response." };
    return { status: "suitable", reason: "No significant added-sugar sources detected among recognized ingredients." };
  }
  if (cond === "Pregnant") {
    if (flags.has("caffeine")) return { status: "caution", reason: "Contains caffeine — keep total daily intake within recommended pregnancy limits." };
    if (matched.some(i => i.concern_level === "high")) return { status: "caution", reason: "Contains one or more high-concern additives — consider limiting during pregnancy." };
    return { status: "suitable", reason: "No caffeine or high-concern additives detected among recognized ingredients." };
  }
  if (cond === "Kidney disease") {
    const highSodium = flags.has("high_sodium_source") || (nutrition.sodium_mg != null && nutrition.sodium_mg > 300);
    if (highSodium) return { status: "caution", reason: "Contains sodium sources — people with kidney disease often need to limit sodium intake." };
    return { status: "suitable", reason: "No major sodium sources detected among recognized ingredients." };
  }
  if (cond === "Child (under 12)") {
    if (matched.some(i => i.category === "artificial_color")) return { status: "caution", reason: "Contains artificial coloring, which some studies link to hyperactivity in children." };
    if (flags.has("caffeine")) return { status: "avoid", reason: "Contains caffeine, generally not recommended for young children." };
    if (flags.has("sugar")) return { status: "caution", reason: "Contains added sugar — fine occasionally, best in moderation for children." };
    return { status: "suitable", reason: "No artificial colors, caffeine, or major sugar sources detected." };
  }
  if (cond === "Heart / hypertension") {
    const highSodium = flags.has("high_sodium_source") || (nutrition.sodium_mg != null && nutrition.sodium_mg > 300);
    if (flags.has("trans_fat")) return { status: "avoid", reason: "Contains a trans-fat source, strongly linked to heart disease risk." };
    if (highSodium) return { status: "caution", reason: "Contains sodium sources — relevant for blood pressure management." };
    return { status: "suitable", reason: "No trans fat or major sodium sources detected among recognized ingredients." };
  }
  if (cond === "Gluten sensitivity") {
    if (flags.has("gluten")) return { status: "avoid", reason: "Contains wheat or another gluten-containing grain." };
    return { status: "suitable", reason: "No gluten-containing ingredients detected among recognized items." };
  }
  return { status: "suitable", reason: "No specific concerns identified for this group among recognized ingredients." };
}

function evaluateDiet(diet, matched) {
  if (diet === "vegan") {
    const nonVegan = matched.filter(i => !i.vegan).map(i => i.name);
    if (nonVegan.length) return { status: "avoid", reason: `Contains non-vegan ingredient(s): ${nonVegan.join(", ")}.` };
    return { status: "suitable", reason: "No animal-derived ingredients detected among recognized items." };
  }
  if (diet === "vegetarian") {
    const nonVeg = matched.filter(i => !i.vegetarian).map(i => i.name);
    if (nonVeg.length) return { status: "avoid", reason: `Contains non-vegetarian ingredient(s): ${nonVeg.join(", ")}.` };
    return { status: "suitable", reason: "No meat, fish, or egg-derived ingredients detected among recognized items." };
  }
  return { status: "suitable", reason: "No concerns identified." };
}

function generalPopulationNote(matched) {
  const high = matched.filter(i => i.concern_level === "high").map(i => i.name);
  if (high.length) {
    return { group: "General adult population", status: "caution", reason: `Contains higher-concern ingredient(s): ${high.join(", ")}. Fine occasionally, best in moderation.` };
  }
  return { group: "General adult population", status: "suitable", reason: "No high-concern ingredients detected among recognized items." };
}

function suggestAlternatives(matched, processingLevel) {
  const suggestions = [];
  const allFlags = new Set();
  matched.forEach(ing => ing.flags.forEach(f => allFlags.add(f)));

  if (matched.some(i => i.category === "artificial_color")) {
    suggestions.push({ name: "A version colored with natural extracts (beetroot, turmeric, spirulina)", reason: "Avoids synthetic dyes linked to hyperactivity concerns in some studies." });
  }
  if (allFlags.has("sugar")) {
    suggestions.push({ name: "A no-added-sugar or naturally sweetened version", reason: "Reduces added sugar while keeping flavor." });
  }
  if (processingLevel === "ultra-processed") {
    suggestions.push({ name: "A minimally processed or single-ingredient alternative", reason: "Fewer additives generally means a shorter, simpler ingredient list." });
  }
  if (matched.some(i => i.category === "preservative" && (i.concern_level === "moderate" || i.concern_level === "high"))) {
    suggestions.push({ name: "A fresh or refrigerated version with shorter shelf life", reason: "Often relies on cold storage instead of chemical preservatives." });
  }
  return suggestions;
}
