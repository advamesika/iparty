const express = require('express');
const { GoogleGenAI } = require('@google/genai');

const router = express.Router();
let ai;

function getAi() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured');
  }
  ai ||= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return ai;
}

async function generatePartyPlan({ budget, concept, region = 'all', guestCount = 50 }) {
  const prompt = `
    You are an expert event planner. Create a detailed party plan based on the following parameters:
    - Total Budget: ${budget} ILS
    - Party Concept / Idea: ${concept}
    - Region: ${region}
    - Estimated Guests: ${guestCount}

    Return ONLY a valid JSON object matching this exact structure (no markdown, no extra text):
    {
      "event_title": "string",
      "concept_summary": "string",
      "budget_allocation": [
        { "category": "string", "estimated_cost": number, "notes": "string" }
      ],
      "recommended_vendors": [
        { "category": "string", "suggested_type": "string", "max_price": number }
      ],
      "recommended_ticket_price": number,
      "checklist": [
        { "task": "string", "days_before_event": number }
      ]
    }
  `;

  const response = await getAi().models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      temperature: 0.7
    }
  });

  return JSON.parse(response.text);
}

router.post('/api/v1/ai/party-plan', async (req, res) => {
  try {
    const { budget, concept, region, guestCount } = req.body;

    if (!budget || typeof budget !== 'number' || budget <= 0) {
      return res.status(400).json({
        error: {
          code: 'INVALID_BUDGET',
          message: 'Please provide a positive numeric budget.'
        }
      });
    }

    if (!concept || typeof concept !== 'string' || concept.trim().length < 3) {
      return res.status(400).json({
        error: {
          code: 'INVALID_CONCEPT',
          message: 'Please provide a valid party concept (at least 3 characters).'
        }
      });
    }

    if (guestCount !== undefined && (!Number.isInteger(guestCount) || guestCount <= 0)) {
      return res.status(400).json({
        error: {
          code: 'INVALID_GUEST_COUNT',
          message: 'Guest count must be a positive integer.'
        }
      });
    }

    const plan = await generatePartyPlan({
      budget,
      concept: concept.trim(),
      region,
      guestCount
    });

    return res.status(200).json({
      success: true,
      input: { budget, concept: concept.trim(), region, guestCount },
      plan
    });
  } catch (err) {
    console.error('AI Party Planner Error:', err);
    return res.status(500).json({
      error: {
        code: 'AI_PLANNER_FAILED',
        message: 'Failed to generate the party plan. Please try again.'
      }
    });
  }
});

module.exports = router;
