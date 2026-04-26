import os
import re
import mysql.connector
from mysql.connector import Error
import PyPDF2
import json
import time
from datetime import datetime

class PDFPaperExtractor:
    def __init__(self):
        # 使用您提供的MySQL配置
        self.db_config = {
            'host': 'localhost',
            'database': 'mydemo',
            'user': 'root',
            'password': '123456'
        }
        
        # PDF文件夹路径 - 请修改为您的PDF文件夹路径
        self.pdf_folder = r"D:\code\papers_to_process"  # 请替换为您的实际路径
        
        # 产品关键词词典
        self.product_dict = {
            'beta-carotene': {'chem': 'terpenoid', 'func': 'nutraceutical'},
            'artemisinin': {'chem': 'sesquiterpene', 'func': 'pharmaceutical'},
            'ethanol': {'chem': 'alcohol', 'func': 'biofuel'},
            'lactic acid': {'chem': 'organic acid', 'func': 'chemical'},
            'fatty acid': {'chem': 'lipid', 'func': 'biofuel'},
            'vanillin': {'chem': 'phenolic', 'func': 'flavor'},
            'resveratrol': {'chem': 'polyphenol', 'func': 'nutraceutical'},
            'squalene': {'chem': 'triterpenoid', 'func': 'cosmetic'},
            'lycopene': {'chem': 'carotenoid', 'func': 'nutraceutical'},
            'butanol': {'chem': 'alcohol', 'func': 'biofuel'},
            'isoprenoid': {'chem': 'terpenoid', 'func': 'chemical'},
            'polyhydroxyalkanoate': {'chem': 'polymer', 'func': 'material'},
            'cellulose': {'chem': 'polysaccharide', 'func': 'material'}
        }
        
        # 宿主生物关键词
        self.host_keywords = {
            'yeast': ['yeast', 'saccharomyces', 'cerevisiae', 'pichia', 'pastoris'],
            'e.coli': ['e. coli', 'escherichia coli', 'e.coli'],
            'bacillus': ['bacillus', 'subtilis'],
            'cyanobacteria': ['cyanobacteria', 'synechocystis', 'synechococcus']
        }
        
        # 功效关键词
        self.function_keywords = {
            'pharmaceutical': ['drug', 'pharmaceutical', 'therapeutic', 'medicine', 'treatment'],
            'nutraceutical': ['nutraceutical', 'supplement', 'vitamin', 'antioxidant'],
            'biofuel': ['biofuel', 'fuel', 'energy', 'ethanol', 'biodiesel'],
            'material': ['material', 'polymer', 'plastic', 'bioplastic'],
            'chemical': ['chemical', 'solvent', 'acid', 'precursor'],
            'flavor': ['flavor', 'fragrance', 'aroma', 'perfume']
        }
    
    def setup_database(self):
        """创建数据库和表结构"""
        try:
            conn = mysql.connector.connect(**self.db_config)
            cursor = conn.cursor()
            
            # 创建产品表
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS yeast_products (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    product_name VARCHAR(255) NOT NULL,
                    host_organism VARCHAR(255),
                    `function` VARCHAR(255),
                    chemical_property VARCHAR(255),
                    grna_sequence TEXT,
                    paper_title TEXT,
                    paper_authors TEXT,
                    journal_name VARCHAR(500),
                    publication_year INT,
                    pdf_filename VARCHAR(500),
                    file_path VARCHAR(1000),
                    extraction_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            """)
            
            print("✅ 数据库设置完成!")
            conn.commit()
            cursor.close()
            conn.close()
            return True
            
        except Error as e:
            print(f"❌ 数据库错误: {e}")
            return False
    
    def extract_text_from_pdf(self, pdf_path):
        """从PDF文件中提取文本"""
        try:
            with open(pdf_path, 'rb') as file:
                pdf_reader = PyPDF2.PdfReader(file)
                text = ""
                
                # 提取前5页的内容（通常是摘要、引言和方法部分）
                for page_num in range(min(5, len(pdf_reader.pages))):
                    page = pdf_reader.pages[page_num]
                    text += page.extract_text() + "\n"
                
                return text
        except Exception as e:
            print(f"❌ 提取PDF文本错误: {e}")
            return ""
    
    def extract_paper_metadata(self, pdf_path, text):
        """从PDF文本中提取论文元数据"""
        # 尝试提取标题（通常是第一行或最长的行）
        lines = text.split('\n')
        title = ""
        if lines:
            # 假设标题是文本中较长的一行
            title_candidates = [line.strip() for line in lines if len(line.strip()) > 20 and len(line.strip()) < 200]
            if title_candidates:
                title = title_candidates[0]
        
        # 尝试提取年份
        year_match = re.search(r'(19|20)\d{2}', text)
        year = int(year_match.group()) if year_match else None
        
        # 尝试提取期刊名称
        journal_patterns = [
            r'Journal of [A-Za-z\s]+',
            r'Nature [A-Za-z\s]*',
            r'Science [A-Za-z\s]*',
            r'Proceedings of [A-Za-z\s]+',
            r'[A-Z][a-z]+ [A-Za-z\s]*[Cc]hemistry',
            r'[A-Z][a-z]+ [A-Za-z\s]*[Bb]iology',
            r'[A-Z][a-z]+ [A-Za-z\s]*[Ee]ngineering'
        ]
        
        journal = ""
        for pattern in journal_patterns:
            match = re.search(pattern, text)
            if match:
                journal = match.group()
                break
        
        return {
            'title': title,
            'year': year,
            'journal': journal,
            'filename': os.path.basename(pdf_path),
            'file_path': pdf_path
        }
    
    def extract_product_info(self, text):
        """从文本中提取产品信息"""
        product_info = {
            'product_name': 'unknown',
            'host_organism': 'unknown', 
            'function': 'unknown',
            'chemical_property': 'unknown',
            'grna_sequence': 'no'
        }
        
        text_lower = text.lower()
        
        # 识别产品
        for product, info in self.product_dict.items():
            if product in text_lower:
                product_info['product_name'] = product
                product_info['chemical_property'] = info['chem']
                product_info['function'] = info['func']
                break
        
        # 如果未匹配到已知产品，尝试通过关键词识别
        if product_info['product_name'] == 'unknown':
            for product, info in self.product_dict.items():
                # 检查产品名称中的关键词
                product_words = product.split()
                if any(word in text_lower for word in product_words if len(word) > 3):
                    product_info['product_name'] = product
                    product_info['chemical_property'] = info['chem']
                    product_info['function'] = info['func']
                    break
        
        # 识别宿主生物
        for host_type, keywords in self.host_keywords.items():
            if any(keyword in text_lower for keyword in keywords):
                product_info['host_organism'] = host_type
                break
        
        # 识别功效（如果未从产品词典中获取）
        if product_info['function'] == 'unknown':
            for func_type, keywords in self.function_keywords.items():
                if any(keyword in text_lower for keyword in keywords):
                    product_info['function'] = func_type
                    break
        
        # 识别gRNA序列
        grna_matches = re.findall(r'[ATCGU]{18,22}', text.upper())
        valid_grnas = [seq for seq in grna_matches if 18 <= len(seq) <= 22]
        if valid_grnas:
            product_info['grna_sequence'] = valid_grnas[0]
        
        return product_info
    
    def save_to_database(self, product_data, paper_metadata):
        """将数据保存到MySQL数据库"""
        try:
            conn = mysql.connector.connect(**self.db_config)
            cursor = conn.cursor()
            
            insert_query = """
                INSERT INTO yeast_products 
                (product_name, host_organism, `function`, chemical_property, grna_sequence, 
                 paper_title, paper_authors, journal_name, publication_year, pdf_filename, file_path)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """
            
            cursor.execute(insert_query, (
                product_data['product_name'],
                product_data['host_organism'],
                product_data['function'],
                product_data['chemical_property'],
                product_data['grna_sequence'],
                paper_metadata['title'],
                '',  # 作者信息暂时留空
                paper_metadata['journal'],
                paper_metadata['year'],
                paper_metadata['filename'],
                paper_metadata['file_path']
            ))
            
            conn.commit()
            cursor.close()
            conn.close()
            print(f"✅ 成功保存: {product_data['product_name']} - {paper_metadata['filename']}")
            return True
            
        except Error as e:
            print(f"❌ 数据库保存错误: {e}")
            return False
    
    def scan_pdf_folder(self):
        """扫描PDF文件夹并处理所有PDF文件"""
        if not os.path.exists(self.pdf_folder):
            print(f"❌ 文件夹不存在: {self.pdf_folder}")
            return []
        
        pdf_files = [f for f in os.listdir(self.pdf_folder) if f.lower().endswith('.pdf')]
        
        if not pdf_files:
            print(f"❌ 在文件夹中未找到PDF文件: {self.pdf_folder}")
            return []
        
        print(f"📁 找到 {len(pdf_files)} 个PDF文件")
        
        results = []
        processed_count = 0
        
        for pdf_file in pdf_files:
            pdf_path = os.path.join(self.pdf_folder, pdf_file)
            print(f"\n📄 处理文件: {pdf_file}")
            
            # 提取PDF文本
            text = self.extract_text_from_pdf(pdf_path)
            
            if not text:
                print(f"   ❌ 无法提取文本，跳过")
                continue
            
            # 提取论文元数据
            paper_metadata = self.extract_paper_metadata(pdf_path, text)
            
            # 提取产品信息
            product_info = self.extract_product_info(text)
            
            # 保存到数据库
            if product_info['product_name'] != 'unknown':
                if self.save_to_database(product_info, paper_metadata):
                    results.append({
                        'product_info': product_info,
                        'paper_metadata': paper_metadata
                    })
                    processed_count += 1
            else:
                print(f"   ⚠️ 未识别出具体产物，跳过")
        
        return results, processed_count
    
    def query_database(self):
        """查询数据库内容"""
        try:
            conn = mysql.connector.connect(**self.db_config)
            cursor = conn.cursor()
            
            sql = """
                SELECT id, product_name, host_organism, `function`, chemical_property, 
                       grna_sequence, paper_title, journal_name, publication_year, pdf_filename
                FROM yeast_products
            """
            
            cursor.execute(sql)
            results = cursor.fetchall()
            
            print(f"\n📋 数据库查询结果 ({len(results)} 条记录):")
            print("=" * 120)
            for row in results:
                print(f"ID: {row[0]}")
                print(f"   产品: {row[1]}")
                print(f"   宿主: {row[2]}")
                print(f"   功效: {row[3]}")
                print(f"   化学属性: {row[4]}")
                print(f"   gRNA序列: {row[5]}")
                print(f"   论文标题: {row[6][:80] if row[6] else 'N/A'}...")
                print(f"   期刊: {row[7] if row[7] else 'N/A'}")
                print(f"   年份: {row[8] if row[8] else 'N/A'}")
                print(f"   文件: {row[9]}")
                print("-" * 120)
            
            cursor.close()
            conn.close()
            return results
            
        except Error as e:
            print(f"❌ 数据库查询错误: {e}")
            return []
    
    def run_extraction(self):
        """运行完整的PDF提取流程"""
        print("=" * 60)
        print("📚 PDF论文信息提取工具")
        print("=" * 60)
        
        # 设置数据库
        if not self.setup_database():
            print("❌ 数据库设置失败，程序终止")
            return
        
        # 扫描并处理PDF文件
        results, processed_count = self.scan_pdf_folder()
        
        # 显示结果摘要
        if results:
            print(f"\n🎉 提取完成! 成功处理 {processed_count} 个PDF文件")
            self.display_summary(results)
        else:
            print("\n😞 未找到任何产品信息")
        
        # 显示数据库内容
        self.query_database()
        
        return results
    
    def display_summary(self, results):
        """显示结果摘要"""
        print("\n" + "=" * 60)
        print("📊 提取结果摘要")
        print("=" * 60)
        
        # 统计产品类型
        product_counts = {}
        for result in results:
            product = result['product_info']['product_name']
            product_counts[product] = product_counts.get(product, 0) + 1
        
        print("\n📈 产品统计:")
        for product, count in product_counts.items():
            print(f"   {product}: {count} 篇论文")
        
        print("\n🧬 详细结果:")
        for i, result in enumerate(results, 1):
            product_info = result['product_info']
            paper_metadata = result['paper_metadata']
            
            print(f"\n{i}. {product_info['product_name'].upper()}")
            print(f"   宿主: {product_info['host_organism']}")
            print(f"   功效: {product_info['function']}")
            print(f"   化学属性: {product_info['chemical_property']}")
            print(f"   gRNA: {product_info['grna_sequence']}")
            print(f"   论文: {paper_metadata['title'][:70] if paper_metadata['title'] else 'N/A'}...")
            print(f"   文件: {paper_metadata['filename']}")

# 主程序
if __name__ == "__main__":
    extractor = PDFPaperExtractor()
    results = extractor.run_extraction()
    
    print("\n" + "=" * 60)
    print("🎊 程序执行完成!")
    print("=" * 60)