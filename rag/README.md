# rag：用問的查優惠（RAG + MCP）

把爬蟲每天抓到的優惠（`data/crawled/*.json`，目前 588 筆去重後）變成可以用自然語言問的資料庫。做法分兩種：

- **RAG**：先找出相關的優惠，再交給 Claude 寫答案，答案裡每一句都附上它依據的那則新聞。
- **MCP server**：把搜尋功能包成工具，讓 Claude Code、Claude Desktop 這類 AI 助理直接呼叫。

```
問題 ──► 檢索（BM25 + 向量，RRF 合併）──► 前 k 筆優惠
                                            │
            ┌───────────────────────────────┴───────────────────────┐
            ▼                                                       ▼
   ask.py：每筆優惠當一份 document，                       server.py：MCP 工具 search_offers，
   開 citations 給 Claude 回答，                           由呼叫它的 AI 助理自己寫答案
   回傳 [1][2] 註腳和來源網址                               （這端不需要 API 金鑰）
```

## 怎麼跑

```powershell
pip install -r rag/requirements.txt

python -m rag.ask "生日優惠" --retrieve-only               # 只看搜尋結果，不呼叫 API
python -m rag.ask "現在有哪些咖啡買一送一？"                # 要 ANTHROPIC_API_KEY
python -m rag.evals --show-misses                           # 跑檢索評估
python -m unittest tests.test_rag                           # 測試，不連網
```

接到 Claude Code（在 tw-deals 資料夾執行）：

```powershell
claude mcp add tw-deals -- python -m rag.server
```

之後在 Claude Code 問「這週台北有什麼百貨滿額送？」，它就會呼叫 `search_offers`。

## 每個檔案在做什麼

| 檔案 | 內容 |
|---|---|
| `corpus.py` | 讀所有爬蟲檔，同一則優惠出現在很多天的只留最新一份；定義「一筆優惠要拿哪些文字去比對」 |
| `retrieve.py` | 三種檢索：BM25、向量、混合。另外處理日期、類別、地區篩選 |
| `answer.py` | 組 Claude API 請求：每筆優惠一份 document、開 citations，再把回應轉成帶註腳的答案 |
| `ask.py` | 命令列介面 |
| `server.py` | MCP server，提供 `search_offers`、`get_offer`、`list_categories` 三個工具 |
| `evals.py`、`eval_queries.json` | 30 題評估集與計分 |

## 關鍵設計，面試會被問的

**1. 中文怎麼做關鍵字搜尋？**
中文沒有空格，所以把字切成「單字＋相鄰兩字」：「買一送一」切成 買／一／送／一／買一／一送／送一。這樣不用斷詞套件也能比對。BM25 再依照「這個詞在全部優惠裡多罕見」加權，「壽星」比「優惠」重要得多。

**2. 為什麼要向量檢索？**
關鍵字搜尋找不到換句話說的情況：問「生日」，資料寫的是「壽星」。向量檢索用一個小型多語言模型（fastembed 在本機跑，不用金鑰），把每筆優惠轉成 384 維的向量，問題也轉成向量，比較兩者的方向有多接近。

**3. 為什麼用 RRF 合併兩種結果？**
BM25 的分數和向量的相似度單位不同，不能直接相加。Reciprocal Rank Fusion 只看名次：每份清單給 1 ÷ (60 + 名次)，兩邊加總。任一邊排得前面的優惠都會浮上來。

**4. 怎麼確定答案沒有亂編？**
每筆優惠用獨立的 document 區塊送給 Claude，並開啟 `citations`。Claude 每段話依據哪份文件，回應裡都會標出來，程式再轉成 [1][2] 註腳和新聞網址。沒有引用的句子一眼就看得出來。system prompt 也要求文件裡沒有的資訊就說找不到。

**5. 怎麼知道檢索好不好？**
看 `evals.py`。每題的正確答案用規則定義，例如「內文含『壽星』或『生日』」，不是人工挑的，所以可以重跑、可以重現。題目故意換句話說。

## 評估結果（2026-12-02，588 筆優惠、30 題、取前 5 筆）

| 方法 | hit@5 | precision@5 | MRR |
|---|---|---|---|
| BM25（關鍵字） | 93% | 59% | 0.87 |
| 向量（MiniLM-L12 多語言） | 80% | 43% | 0.63 |
| 混合（RRF） | 93% | 58% | 0.84 |
| 向量（較大的 mpnet-base） | 70% | 38% | 0.61 |

指標說明：
- **hit@5**：前 5 筆裡至少有一筆正確的題目比例。
- **precision@5**：前 5 筆裡正確的比例。
- **MRR**：第一筆正確答案名次的倒數，取平均。

**怎麼解讀：**
- 優惠標題短，又充滿品牌名和數字，關鍵字搜尋本來就強。單用向量檢索明顯比較差。
- 換成較大的向量模型反而更差，所以預設保留小模型。
- 混合法救回 BM25 漏掉的「生日 → 壽星」，但又漏了「吃到飽買一送一」「雙11咖啡寄杯」，總分持平。

**下一步可以試：**
- 用 Claude 改寫問題（query rewriting）。
- 給 BM25 和向量不同權重。
- 把評估集擴大到 100 題以上再比較。30 題的差距還在誤差範圍內。
