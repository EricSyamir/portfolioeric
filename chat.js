(function(){
    // Wait for DOM to be ready
    function initChat() {
        // Gemini API Configuration - Loaded from external config file
        // Check if config is available, otherwise use fallback (should not happen in production)
        const config = window.CHAT_CONFIG || {};
        const GEMINI_API_KEY = config.GEMINI_API_KEY || '';
        const GEMINI_MODEL = config.GEMINI_MODEL || 'gemini-2.0-flash';
        const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
        
        // Validate API key exists
        if (!GEMINI_API_KEY) {
            console.error('Chat: API key not configured. Please ensure config.js is loaded.');
            return;
        }

        // Helper to truncate text to reduce token usage
        function truncateText(text, maxLength = 200) {
            if (!text || text.length <= maxLength) return text;
            return text.substring(0, maxLength) + '...';
        }

        // Collect portfolio context from DOM (optimized to reduce tokens)
        function collectContext(){
            const getText = (sel, maxLen = 150) => {
                const text = Array.from(document.querySelectorAll(sel))
                    .map(el => el.innerText.trim())
                    .join('\n');
                return truncateText(text, maxLen);
            };
            
            const name = document.querySelector('.hero-title')?.innerText || '';
            const role = document.querySelector('.hero-role')?.innerText || '';
            const scholarship = document.querySelector('.hero-scholarship')?.innerText || '';
            
            // Truncate longer sections to save tokens
            const summary = truncateText(getText('#about .summary-content p'), 200);
            const education = truncateText(getText('#education .education-card'), 200);
            const skills = truncateText(getText('#skills .skill-card'), 250);
            const experience = truncateText(getText('#experience .experience-item'), 300);
            const awards = truncateText(getText('.awards-section .award-card'), 200);
            const projects = truncateText(getText('#projects .project-card'), 300);
            const certs = truncateText(getText('.certifications-section .certification-card'), 100);
            
            return [
                `Name: ${name}`,
                `Role: ${role}`,
                `Scholarship: ${scholarship}`,
                `Summary: ${summary}`,
                `Education: ${education}`,
                `Skills: ${skills}`,
                `Experience: ${experience}`,
                `Awards: ${awards}`,
                `Projects: ${projects}`,
                `Certifications: ${certs}`
            ].join('\n\n');
        }

        const SYSTEM_PROMPT = `You are Eric's portfolio assistant. Answer concisely using ONLY the provided context extracted from the page. If a question is outside the context (e.g., salary, personal data not present), politely say you don't have that information. Use friendly, professional tone. Where relevant, refer users to project buttons or the contact button. Never fabricate details.`;

        // UI elements
        const widget = document.getElementById('chat-widget');
        if (!widget) {
            console.error('Chat widget not found');
            return;
        }
        const toggleBtn = document.getElementById('chat-toggle');
        const panel = document.getElementById('chat-panel');
        const closeBtn = document.getElementById('chat-close');
        const messagesEl = document.getElementById('chat-messages');
        const inputEl = document.getElementById('chat-input');
        const sendBtn = document.getElementById('chat-send');

        // Check if all required elements exist
        if (!toggleBtn || !panel || !closeBtn || !messagesEl || !inputEl || !sendBtn) {
            console.error('Chat elements not found:', {
                toggleBtn: !!toggleBtn,
                panel: !!panel,
                closeBtn: !!closeBtn,
                messagesEl: !!messagesEl,
                inputEl: !!inputEl,
                sendBtn: !!sendBtn
            });
            return;
        }


        function appendMessage(text, role){
            const div = document.createElement('div');
            div.className = 'chat-msg ' + role;
            div.textContent = text;
            messagesEl.appendChild(div);
            messagesEl.scrollTop = messagesEl.scrollHeight;
        }

        function extractTextFromGemini(data){
            try {
                const cand = data && data.candidates && data.candidates[0];
                const txt = cand && cand.content && cand.content.parts && cand.content.parts[0] && cand.content.parts[0].text;
                if (typeof txt === 'string' && txt.trim()) return txt.trim();
                
                // Handle quota/rate limit errors specifically
                if (data && data.error) {
                    const errorMsg = data.error.message || '';
                    const errorStatus = data.error.status || '';
                    
                    // Check for quota exceeded errors
                    if (errorMsg.includes('quota') || errorMsg.includes('Quota exceeded') || 
                        errorMsg.includes('rate limit') || errorStatus === 'RESOURCE_EXHAUSTED') {
                        const retryAfter = errorMsg.match(/retry in ([\d.]+)s/i);
                        const retrySeconds = retryAfter ? Math.ceil(parseFloat(retryAfter[1])) : 60;
                        return `QUOTA_ERROR:${retrySeconds}`;
                    }
                    
                    return `Error: ${errorMsg || errorStatus || 'Unknown error'}`;
                }
                return 'Sorry, I could not get a response.';
            } catch(e){
                return 'Sorry, I could not get a response.';
            }
        }

        // Rate limiting - track last request time
        let lastRequestTime = 0;
        const MIN_REQUEST_INTERVAL = 3000; // 3 seconds between API requests

        async function askGemini(question, retryCount = 0){
            // Rate limiting - prevent too many requests
            const now = Date.now();
            const timeSinceLastRequest = now - lastRequestTime;
            if (timeSinceLastRequest < MIN_REQUEST_INTERVAL && retryCount === 0) {
                await new Promise(resolve => setTimeout(resolve, MIN_REQUEST_INTERVAL - timeSinceLastRequest));
            }
            lastRequestTime = Date.now();

            const context = collectContext();
            
            // Build the prompt with system, context, and user question (optimized)
            const fullPrompt = `${SYSTEM_PROMPT}\n\nContext:\n${context}\n\nUser Question: ${question}`;
            
            // Try gemini-1.5-flash first (better free tier limits)
            // Fallback order: 1.5-flash -> 1.5-flash-002 -> 1.5-pro (if available)
            const modelsToTry = ['gemini-2.0-flash', 'gemini-2.0-flash-lite'];
            let endpoint = `${GEMINI_BASE_URL}${encodeURIComponent(modelsToTry[0])}:generateContent?key=${GEMINI_API_KEY}`;
            
            const payload = {
                contents: [{
                    parts: [{ text: fullPrompt }]
                }],
                generationConfig: {
                    temperature: 0.2,
                    topP: 0.95,
                    topK: 40,
                    maxOutputTokens: 250 // Further reduced to save tokens
                }
            };

            try {
                let res = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                let data = await res.json();

                // Handle quota errors with retry logic
                if (!res.ok) {
                    const errorText = extractTextFromGemini(data);
                    
                    // Check if it's a quota error
                    if (errorText.startsWith('QUOTA_ERROR:')) {
                        const retrySeconds = parseInt(errorText.split(':')[1]) || 60;
                        
                        // If retry count is 0 and we have retry info, wait and retry once
                        if (retryCount === 0 && retrySeconds < 120) {
                            await new Promise(resolve => setTimeout(resolve, retrySeconds * 1000));
                            return askGemini(question, 1); // Retry once
                        }
                        
                        return `⚠️ Rate limit reached. Please wait ${retrySeconds} seconds before trying again. The free tier has daily limits.`;
                    }
                    
                    // If model not found or quota exceeded, try other free models
                    if (res.status === 404 || res.status === 400 || errorText.startsWith('QUOTA_ERROR:')) {
                        for (let i = 1; i < modelsToTry.length; i++) {
                            endpoint = `${GEMINI_BASE_URL}${encodeURIComponent(modelsToTry[i])}:generateContent?key=${GEMINI_API_KEY}`;
                            res = await fetch(endpoint, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify(payload)
                            });
                            data = await res.json();
                            if (res.ok) break;
                            
                            // If still quota error, break to show message
                            const newError = extractTextFromGemini(data);
                            if (newError.startsWith('QUOTA_ERROR:')) {
                                break;
                            }
                        }
                    }
                    
                    if (!res.ok) {
                        return errorText;
                    }
                }
                
                return extractTextFromGemini(data);
            } catch(error) {
                console.error('Gemini API error:', error);
                return 'Error: Unable to connect to the assistant. Please try again later.';
            }
        }

        function send(){
            const q = (inputEl.value || '').trim();
            if (!q) return;
            
            // Disable input while processing
            inputEl.disabled = true;
            sendBtn.disabled = true;
            
            appendMessage(q, 'user');
            inputEl.value = '';
            appendMessage('Thinking...', 'assistant');
            
            askGemini(q).then(ans => {
                const finalText = (typeof ans === 'string') ? ans : JSON.stringify(ans);
                if (messagesEl.lastElementChild) {
                    messagesEl.lastElementChild.textContent = finalText;
                    
                    // Add special styling for quota errors
                    if (finalText.includes('Rate limit') || finalText.includes('quota')) {
                        messagesEl.lastElementChild.classList.add('quota-error');
                    }
                }
            }).catch((e)=>{
                if (messagesEl.lastElementChild) {
                    messagesEl.lastElementChild.textContent = 'Error contacting assistant. Please try again later.';
                }
            }).finally(() => {
                // Re-enable input
                inputEl.disabled = false;
                sendBtn.disabled = false;
                inputEl.focus();
            });
        }

        // Attach event listeners
        toggleBtn.addEventListener('click', (e)=>{
            e.preventDefault();
            e.stopPropagation();
            panel.classList.toggle('open');
            panel.setAttribute('aria-hidden', panel.classList.contains('open') ? 'false' : 'true');
        });
        closeBtn.addEventListener('click', (e)=>{
            e.preventDefault();
            e.stopPropagation();
            panel.classList.remove('open');
            panel.setAttribute('aria-hidden', 'true');
        });
        sendBtn.addEventListener('click', (e)=>{
            e.preventDefault();
            send();
        });
        inputEl.addEventListener('keydown', (e)=>{ 
            if (e.key === 'Enter') {
                e.preventDefault();
                send();
            }
        });

        // Auto-greet
        setTimeout(()=>{
            appendMessage('Hi! I\'m Eric\'s assistant. Ask me anything about his skills, projects, or experience.', 'assistant');
        }, 400);
    }

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initChat);
    } else {
        // DOM is already ready
        initChat();
    }
})();
