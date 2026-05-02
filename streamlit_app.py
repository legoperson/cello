from pathlib import Path

import streamlit as st
import streamlit.components.v1 as components


BASE_DIR = Path(__file__).resolve().parent


def build_embedded_html() -> str:
    html = (BASE_DIR / "index.html").read_text(encoding="utf-8")
    css = (BASE_DIR / "style.css").read_text(encoding="utf-8")
    js = (BASE_DIR / "app.js").read_text(encoding="utf-8")

    html = html.replace('<link rel="stylesheet" href="./style.css" />', f"<style>{css}</style>")
    html = html.replace('<script src="./app.js"></script>', f"<script>{js}</script>")
    return html


st.set_page_config(page_title="大提琴声音监听", layout="wide")

st.title("大提琴声音监听")
st.caption("Streamlit 版本。点击页面里的“开始监听”后，浏览器会请求麦克风权限。")

components.html(build_embedded_html(), height=1500, scrolling=True)
