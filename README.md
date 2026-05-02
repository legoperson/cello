# 大提琴声音监听

## 环境准备

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## 启动方式

```bash
streamlit run streamlit_app.py
```

启动后浏览器会自动打开本地页面。

## 文件说明

- `streamlit_app.py`：Streamlit 入口
- `index.html`：页面结构
- `style.css`：页面样式
- `app.js`：麦克风监听和音高检测逻辑
