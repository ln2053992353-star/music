import requests
import json
import time
import os
import sys
import mysql.connector
from mysql.connector import errorcode
import fitz  # 导入 PyMuPDF

# --- 1. 配置 (CONFIG) ---
# (!!!) 请务必修改以下配置 (!!!)

# 数据库连接配置
DB_CONFIG = {
    'user': 'root',  # 您的 MySQL 用户名
    'password': '123456',  # 您的 MySQL 密码
    'host': '127.0.0.1',  # 数据库主机 (本地一般是 127.0.0.1 或 localhost)
    'database': 'demo1'  # 您的数据库名称
}

# 文件夹配置 (脚本会自动创建它们)
SOURCE_FOLDER_PATH = 'pdfs_to_process'  # 存放 .pdf 论文的文件夹
PROCESSED_FOLDER_PATH = 'processed_pdfs'  # 处理成功后，.pdf 文件会移到这里

# Gemini API 配置
API_KEY = ""  # 留空，Canvas 环境会自动提供
API_URL = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key={API_KEY}"


# --- 2. AI 提取功能 (与之前相同) ---

def fetch_with_backoff(url, payload, max_retries=5, base_delay=1):
    """带指数退避的 API 请求函数。"""
    retries = 0
    delay = base_delay
    while retries < max_retries:
        try:
            response = requests.post(url, json=payload, headers={'Content-Type': 'application/json'},
                                     timeout=180)  # 延长超时
            if response.status_code == 200:
                return response.json()
            elif response.status_code == 429 or response.status_code >= 500:
                print(f"  > API 返回状态码 {response.status_code}。将在 {delay} 秒后重试...")
                time.sleep(delay)
                retries += 1
                delay *= 2
            else:
                print(f"  > API 请求失败，状态码: {response.status_code}")
                print(f"  > 响应内容: {response.text}")
                return None
        except requests.exceptions.RequestException as e:
            print(f"  > API 请求异常: {e}。将在 {delay} 秒后重试...")
            time.sleep(delay)
            retries += 1
            delay *= 2
    print(f"  > 达到最大重试次数 ({max_retries})，API 调用失败。")
    return None


def extract_data_from_text(paper_text):
    """调用 Gemini API 从文本中提取结构化数据。"""
    print("  > 正在调用 AI 进行信息提取...")
    response_schema = {
        "type": "ARRAY", "items": {"type": "OBJECT",
                                   "properties": {
                                       "product_name": {"type": "STRING"},
                                       "grna_map": {"type": "STRING", "description": "gRNA 序列或靶点, 否则为 'N/A'"},
                                       "description": {"type": "STRING", "description": "产物或其生产的简短描述"},
                                       "tags": {"type": "ARRAY", "items": {"type": "STRING"},
                                                "description": "相关标签 (化学属性, 功效, 性能特点等)"}
                                   }, "required": ["product_name", "description", "tags"]
                                   }
    }
    system_instruction = {"parts": [{"text": (
        "你是一位专业的生物技术研究员，专攻酵母代谢工程。"
        "你的任务是仔细阅读所提供的科学论文文本，并提取其中提到的、由酵母生产的工业产物的信息。"
        "请严格按照提供的 JSON 格式返回数据。只关注文本中明确提到的产物。"
        "对于 'grna_map' 字段，如果文本未提及 gRNA 或 CRISPR 相关信息，请将其设置为 'N/A'。"
        "对于 'tags' 字段，请根据文本内容生成相关的化学属性、功效和性能特点标签。"
    )}]}

    MAX_TEXT_LENGTH = 800000
    if len(paper_text) > MAX_TEXT_LENGTH:
        print(f"  > 警告: 文本过长 ({len(paper_text)} 字符)，将截断为前 {MAX_TEXT_LENGTH} 字符。")
        paper_text = paper_text[:MAX_TEXT_LENGTH]

    payload = {
        "contents": [{"role": "user", "parts": [{"text": paper_text}]}],
        "systemInstruction": system_instruction,
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": response_schema}
    }

    api_response = fetch_with_backoff(API_URL, payload)
    if not api_response: return None
    try:
        candidate = api_response.get("candidates", [])[0]
        json_text = candidate.get("content", {}).get("parts", [])[0].get("text", "[]")
        return json.loads(json_text)
    except (IndexError, KeyError, json.JSONDecodeError) as e:
        print(f"  > 解析 AI 响应时出错: {e}")
        return None


# --- 3. 数据库操作功能 (与之前相同) ---

def get_or_create_id(cursor, table, key_column, key_value, extra_cols=None):
    """
    辅助函数：插入新记录或获取已存在记录的 ID。
    """
    if table == 'products' and extra_cols:
        grna = extra_cols.get('grna_map') or "N/A"
        desc = extra_cols.get('description') or "未提供描述"
        sql_insert = f"INSERT IGNORE INTO products (product_name, grna_map, description) VALUES (%s, %s, %s)"
        values = (key_value, grna, desc)
    else:
        sql_insert = f"INSERT IGNORE INTO tags (tag_name) VALUES (%s)"
        values = (key_value,)
    cursor.execute(sql_insert, values)
    item_id = cursor.lastrowid
    if item_id == 0:
        id_column = 'product_id' if table == 'products' else 'tag_id'
        sql_select = f"SELECT {id_column} FROM {table} WHERE {key_column} = %s"
        cursor.execute(sql_select, (key_value,))
        result = cursor.fetchone()
        if result:
            item_id = result[0]
        else:
            raise Exception(f"严重错误: 无法为 '{key_value}' 找到或创建 ID。")
    return item_id


def link_product_to_tag(cursor, product_id, tag_id):
    """在 product_tags 表中创建关联 (IGNORE 避免重复)"""
    sql_link = "INSERT IGNORE INTO product_tags (product_id, tag_id) VALUES (%s, %s)"
    cursor.execute(sql_link, (product_id, tag_id))


# --- 4. 主函数 (Main) ---

def main():
    print("--- 自动化 PDF 处理与数据库导入脚本 ---")

    for path in [SOURCE_FOLDER_PATH, PROCESSED_FOLDER_PATH]:
        if not os.path.exists(path):
            print(f"创建文件夹: {path}")
            os.makedirs(path)

    try:
        all_files = os.listdir(SOURCE_FOLDER_PATH)
        files_to_process = [f for f in all_files if f.lower().endswith('.pdf') and not f.startswith('~')]
    except FileNotFoundError:
        print(f"错误: 来源文件夹 '{SOURCE_FOLDER_PATH}' 不存在。")
        sys.exit(1)

    if not files_to_process:
        print(f"在 '{SOURCE_FOLDER_PATH}' 中未找到 .pdf 文件。")
        print("请将您的论文 .pdf 文件放入该文件夹后重新运行。")
        sys.exit(0)

    print(f"找到 {len(files_to_process)} 个 .pdf 文件待处理。")

    conn = None
    cursor = None
    try:
        conn = mysql.connector.connect(**DB_CONFIG)
        cursor = conn.cursor()
        print(f"成功连接到数据库 '{DB_CONFIG['database']}'。")
    except mysql.connector.Error as err:
        print(f"数据库连接失败: {err}")
        sys.exit(1)

    processed_count = 0
    failed_files = []

    for filename in files_to_process:
        print(f"\n======================================")
        print(f"正在处理文件: {filename}")
        print(f"======================================")

        source_filepath = os.path.join(SOURCE_FOLDER_PATH, filename)
        processed_filepath = os.path.join(PROCESSED_FOLDER_PATH, filename)

        try:
            conn.start_transaction()

            # (*** A. 读取 PDF 文件 - 已修复 Bug ***)
            print(f"  > 正在读取 PDF 文件...")
            paper_text = ""
            page_count = 0  # <-- 在 'with' 外部初始化变量
            try:
                with fitz.open(source_filepath) as doc:
                    page_count = doc.page_count  # <-- 在 'with' 内部获取总页数
                    for page_num, page in enumerate(doc):
                        paper_text += page.get_text() + "\n"

                # <-- 现在这个 print 语句是安全的，因为它使用的是变量 page_count
                print(f"  > 成功提取 {len(paper_text)} 字符 (共 {page_count} 页)。")

            except Exception as pdf_err:
                # 这里的 Exception 会捕获到真正的 PDF 损坏或密码保护错误
                print(f"  > (!) 读取 PDF 文件 '{filename}' 失败: {pdf_err}")
                print(f"  > 此文件可能是损坏的、受密码保护的或格式不支持。")
                conn.rollback()
                # 移动坏文件，避免下次重复处理
                if os.path.exists(processed_filepath):
                    os.remove(processed_filepath)  # 如果目标位置已存在同名文件，先删除
                os.rename(source_filepath, processed_filepath)
                failed_files.append(f"{filename} (PDF 读取失败)")
                continue

            if len(paper_text.strip()) < 100:
                print(f"  > 警告: 文件 '{filename}' 提取的文本内容过短，可能为空白 PDF。已跳过。")
                conn.rollback()
                os.rename(source_filepath, processed_filepath)
                continue

            # (*** B. 调用 AI 提取数据 - 与之前相同 ***)
            extracted_data_list = extract_data_from_text(paper_text)

            if not extracted_data_list:
                print(f"  > AI 未能从 '{filename}' 提取任何数据。")
                conn.rollback()
                failed_files.append(filename)
                continue

            print(f"  > AI 成功提取了 {len(extracted_data_list)} 条产物记录。")

            # (*** C. 循环处理数据并存入数据库 - 与之前相同 ***)
            for item in extracted_data_list:
                product_name = item.get('product_name')
                if not product_name:
                    print("  > 警告: AI 返回了一条没有 'product_name' 的记录，已跳过。")
                    continue

                print(f"\n  --- 正在保存产物: {product_name} ---")

                product_extras = {
                    'grna_map': item.get('grna_map'),
                    'description': item.get('description')
                }
                product_id = get_or_create_id(cursor, 'products', 'product_name', product_name, product_extras)
                print(f"    > P产物 ID: {product_id}")

                tags_list = item.get('tags', [])
                if not tags_list:
                    print(f"    > '{product_name}' 没有标签。")
                    continue

                print(f"    > 正在处理标签: {tags_list}")
                for tag_name in tags_list:
                    if not tag_name.strip(): continue

                    tag_id = get_or_create_id(cursor, 'tags', 'tag_name', tag_name.strip())
                    link_product_to_tag(cursor, product_id, tag_id)
                print(f"    > 成功链接 {len(tags_list)} 个标签。")

            # (*** D. 提交事务 - 与之前相同 ***)
            conn.commit()
            print(f"\n  > 成功提交 '{filename}' 的所有数据到数据库。")
            processed_count += 1

            # (*** E. 移动已处理的文件 - 与之前相同 ***)
            if os.path.exists(processed_filepath):
                os.remove(processed_filepath)  # 如果目标位置已存在同名文件，先删除
            os.rename(source_filepath, processed_filepath)
            print(f"  > 文件已移动到: {processed_filepath}")

        except Exception as e:
            print(f"\n (!) 处理 '{filename}' 时发生严重错误: {e}")
            if conn:
                conn.rollback()
                print("  > 事务已回滚，此文件的数据未存入数据库。")
            failed_files.append(f"{filename} (错误: {e})")

    # 5. 关闭连接并报告 (与之前相同)
    if cursor: cursor.close()
    if conn: conn.close()

    print("\n--- 任务完成 ---")
    print(f"成功处理并导入文件数: {processed_count}")
    if failed_files:
        print(f"处理失败的文件数: {len(failed_files)}")
        print("失败列表 (请检查):")
        for f in failed_files:
            print(f"  - {f}")


if __name__ == "__main__":
    main()