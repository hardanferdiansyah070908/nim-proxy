const express = require('express');
const cors = require('cors');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

const NIM_API_BASE = 'https://integrate.api.nvidia.com/v1';
const NIM_API_KEY = process.env.NIM_API_KEY;

// =============================================
// KONFIGURASI MODEL
// Semua model OpenAI akan diarahkan ke GLM-5.1
// =============================================
const TARGET_MODEL = 'z-ai/glm-5.1';

// Health check
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'NIM Proxy - GLM-5.1',
    model: TARGET_MODEL,
    timestamp: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    model: TARGET_MODEL
  });
});

// List models (agar kompatibel dengan OpenAI format)
app.get('/v1/models', (req, res) => {
  res.json({
    object: 'list',
    data: [
      { id: 'gpt-4', object: 'model', created: Date.now(), owned_by: 'proxy' },
      { id: 'gpt-4o', object: 'model', created: Date.now(), owned_by: 'proxy' },
      { id: 'gpt-3.5-turbo', object: 'model', created: Date.now(), owned_by: 'proxy' },
      { id: 'claude-3-opus', object: 'model', created: Date.now(), owned_by: 'proxy' },
      { id: 'glm-5.1', object: 'model', created: Date.now(), owned_by: 'proxy' }
    ]
  });
});

// Main proxy endpoint
app.post('/v1/chat/completions', async (req, res) => {
  if (!NIM_API_KEY) {
    return res.status(500).json({
      error: { message: 'NIM_API_KEY tidak ditemukan di environment variables', type: 'server_error' }
    });
  }

  try {
    const { messages, temperature, max_tokens, stream } = req.body;

    const nimRequest = {
      model: TARGET_MODEL,
      messages: messages || [],
      temperature: temperature ?? 0.7,
      max_tokens: max_tokens || 2048,
      stream: stream || false
    };

    const nimResponse = await axios.post(
      `${NIM_API_BASE}/chat/completions`,
      nimRequest,
      {
        headers: {
          'Authorization': `Bearer ${NIM_API_KEY}`,
          'Content-Type': 'application/json'
        },
        responseType: stream ? 'stream' : 'json',
        timeout: 60000
      }
    );

    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('Access-Control-Allow-Origin', '*');

      nimResponse.data.on('data', (chunk) => {
        res.write(chunk);
      });

      nimResponse.data.on('end', () => {
        res.end();
      });

      nimResponse.data.on('error', (err) => {
        console.error('Stream error:', err.message);
        res.end();
      });
    } else {
      const data = nimResponse.data;

      const openaiResponse = {
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: req.body.model || TARGET_MODEL,
        choices: data.choices.map((choice) => ({
          index: choice.index || 0,
          message: {
            role: choice.message?.role || 'assistant',
            content: choice.message?.content || ''
          },
          finish_reason: choice.finish_reason || 'stop'
        })),
        usage: data.usage || {
          prompt_tokens: 0,
          completion_tokens: 0,
          total_tokens: 0
        }
      };

      res.json(openaiResponse);
    }
  } catch (error) {
    console.error('Error:', error.response?.data || error.message);

    const status = error.response?.status || 500;
    const message = error.response?.data?.detail || error.message || 'Internal Server Error';

    res.status(status).json({
      error: {
        message: message,
        type: 'proxy_error',
        code: status
      }
    });
  }
});

app.listen(PORT, () => {
  console.log(`NIM Proxy berjalan di port ${PORT}`);
  console.log(`Model: ${TARGET_MODEL}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
});
