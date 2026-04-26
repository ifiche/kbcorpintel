#!/usr/bin/env python3
"""
File Information Categorizer
--------------------------------
Scans all non-hidden files in the current directory and subfolders,
categorizes the information, and saves to a hidden numbered CSV file.
No arguments needed - just run the script.
"""

import os
import sys
import csv
from collections import defaultdict
from datetime import datetime
import mimetypes

try:
    import magic
except ImportError:
    print("Error: python-magic library is required.")
    print("Install it using: pip install python-magic")
    print("On Linux also: sudo apt-get install libmagic1")
    print("On macOS: brew install libmagic")
    print("On Windows: pip install python-magic-bin")
    sys.exit(1)

# Initialize mimetypes
mimetypes.init()

# Category mapping based on MIME types
CATEGORY_MAP = {
    # Text & Documents
    'text/plain': 'Plain Text',
    'text/markdown': 'Markdown Document',
    'text/html': 'HTML Document',
    'text/xml': 'XML Document',
    'text/csv': 'CSV Data (Tabular)',
    'text/calendar': 'Calendar Data',
    'text/rtf': 'Rich Text Document',
    
    # Code & Scripts
    'text/x-python': 'Python Source Code',
    'text/x-java': 'Java Source Code',
    'text/x-c': 'C Source Code',
    'text/x-c++': 'C++ Source Code',
    'text/x-javascript': 'JavaScript Code',
    'text/x-perl': 'Perl Code',
    'text/x-ruby': 'Ruby Code',
    'text/x-go': 'Go Code',
    'text/x-php': 'PHP Code',
    'text/x-script.python': 'Python Script',
    'text/x-shellscript': 'Shell/Bash Script',
    'text/x-sql': 'SQL Script',
    'text/x-yaml': 'YAML Configuration',
    'text/x-json': 'JSON Data',
    'text/x-asm': 'Assembly Code',
    'text/x-lua': 'Lua Script',
    'text/x-r': 'R Script',
    'text/x-swift': 'Swift Code',
    'text/x-kotlin': 'Kotlin Code',
    'text/x-rust': 'Rust Code',
    'text/x-typescript': 'TypeScript Code',
    
    # Images
    'image/jpeg': 'JPEG Image',
    'image/png': 'PNG Image',
    'image/gif': 'GIF Image',
    'image/bmp': 'BMP Image',
    'image/tiff': 'TIFF Image',
    'image/webp': 'WebP Image',
    'image/svg+xml': 'SVG Vector Graphic',
    'image/x-icon': 'Icon File',
    'image/heic': 'HEIC Image',
    'image/raw': 'RAW Image',
    
    # Audio
    'audio/mpeg': 'MP3 Audio',
    'audio/wav': 'WAV Audio',
    'audio/ogg': 'OGG Audio',
    'audio/flac': 'FLAC Audio',
    'audio/x-m4a': 'M4A Audio',
    'audio/x-ms-wma': 'WMA Audio',
    'audio/aac': 'AAC Audio',
    'audio/webm': 'WebM Audio',
    
    # Video
    'video/mp4': 'MP4 Video',
    'video/x-msvideo': 'AVI Video',
    'video/x-matroska': 'MKV Video',
    'video/quicktime': 'MOV Video',
    'video/webm': 'WebM Video',
    'video/x-ms-wmv': 'WMV Video',
    'video/mpeg': 'MPEG Video',
    'video/3gpp': '3GPP Video',
    
    # Archives & Compression
    'application/zip': 'ZIP Archive',
    'application/x-tar': 'TAR Archive',
    'application/x-gzip': 'GZIP Compressed',
    'application/x-bzip2': 'BZIP2 Compressed',
    'application/x-7z-compressed': '7-Zip Archive',
    'application/x-rar-compressed': 'RAR Archive',
    'application/x-xz': 'XZ Compressed',
    'application/x-zstd': 'Zstandard Compressed',
    
    # Documents (Office, PDF)
    'application/pdf': 'PDF Document',
    'application/msword': 'Word Document (Legacy)',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word Document',
    'application/vnd.ms-excel': 'Excel Spreadsheet (Legacy)',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel Spreadsheet',
    'application/vnd.ms-powerpoint': 'PowerPoint Presentation (Legacy)',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint Presentation',
    'application/vnd.oasis.opendocument.text': 'OpenDocument Text',
    'application/vnd.oasis.opendocument.spreadsheet': 'OpenDocument Spreadsheet',
    'application/vnd.oasis.opendocument.presentation': 'OpenDocument Presentation',
    
    # Databases
    'application/x-sqlite3': 'SQLite Database',
    'application/x-msaccess': 'MS Access Database',
    'application/x-leveldb': 'LevelDB Database',
    
    # Executables
    'application/x-executable': 'Executable Binary',
    'application/x-elf': 'ELF Executable',
    'application/x-mach-binary': 'Mach-O Binary',
    'application/x-msdownload': 'Windows Executable (EXE/DLL)',
    'application/x-sharedlib': 'Shared Library',
    'application/x-object': 'Object File',
    
    # Fonts
    'font/ttf': 'TrueType Font',
    'font/otf': 'OpenType Font',
    'font/woff': 'WOFF Font',
    'font/woff2': 'WOFF2 Font',
    'font/collection': 'Font Collection',
    
    # E-books
    'application/epub+zip': 'EPUB E-book',
    'application/x-mobipocket-ebook': 'Mobipocket E-book',
    'application/x-fictionbook+xml': 'FB2 E-book',
    
    # Other
    'application/json': 'JSON Data',
    'application/xml': 'XML Data',
    'application/octet-stream': 'Binary Data',
    'application/x-binary': 'Binary File',
    'message/rfc822': 'Email Message',
    'application/pgp-encrypted': 'PGP Encrypted',
    'application/pgp-signature': 'PGP Signature',
}

# Fallback categories based on file extension
EXTENSION_CATEGORY = {
    '.log': 'Log File',
    '.cfg': 'Configuration File',
    '.ini': 'Configuration File',
    '.conf': 'Configuration File',
    '.config': 'Configuration File',
    '.json': 'JSON Data',
    '.yaml': 'YAML Configuration',
    '.yml': 'YAML Configuration',
    '.toml': 'TOML Configuration',
    '.sql': 'SQL Script',
    '.md': 'Markdown Document',
    '.rst': 'reStructuredText Document',
    '.txt': 'Plain Text',
    '.sh': 'Shell Script',
    '.bash': 'Bash Script',
    '.zsh': 'Zsh Script',
    '.bat': 'Batch Script',
    '.cmd': 'Command Script',
    '.ps1': 'PowerShell Script',
    '.py': 'Python Source Code',
    '.pyc': 'Python Bytecode',
    '.js': 'JavaScript Code',
    '.mjs': 'JavaScript Module',
    '.cjs': 'CommonJS Module',
    '.ts': 'TypeScript Code',
    '.jsx': 'React JSX',
    '.tsx': 'React TypeScript',
    '.java': 'Java Source Code',
    '.class': 'Java Bytecode',
    '.c': 'C Source Code',
    '.h': 'C Header',
    '.cpp': 'C++ Source Code',
    '.hpp': 'C++ Header',
    '.cc': 'C++ Source Code',
    '.cxx': 'C++ Source Code',
    '.go': 'Go Source Code',
    '.rs': 'Rust Source Code',
    '.rb': 'Ruby Code',
    '.pl': 'Perl Code',
    '.pm': 'Perl Module',
    '.php': 'PHP Code',
    '.cs': 'C# Code',
    '.swift': 'Swift Code',
    '.kt': 'Kotlin Code',
    '.kts': 'Kotlin Script',
    '.lua': 'Lua Script',
    '.r': 'R Script',
    '.ipynb': 'Jupyter Notebook',
    '.scala': 'Scala Code',
    '.clj': 'Clojure Code',
    '.exs': 'Elixir Script',
    '.ex': 'Elixir Code',
    '.erl': 'Erlang Code',
    '.hs': 'Haskell Code',
    '.elm': 'Elm Code',
    '.dart': 'Dart Code',
    '.vb': 'Visual Basic Code',
    '.vbs': 'VBScript',
    
    # Data formats
    '.csv': 'CSV Data',
    '.tsv': 'TSV Data',
    '.parquet': 'Parquet Data',
    '.avro': 'Avro Data',
    '.proto': 'Protocol Buffer',
    
    # Certificate & keys
    '.pem': 'PEM Certificate/Key',
    '.crt': 'Certificate',
    '.key': 'Private Key',
    '.pub': 'Public Key',
    '.cer': 'Certificate',
    
    # Disk images
    '.iso': 'ISO Disk Image',
    '.img': 'Disk Image',
    '.dmg': 'Mac Disk Image',
    
    # Other
    '.torrent': 'BitTorrent File',
    '.seed': 'BitTorrent Seed',
}

def get_next_csv_filename():
    """Find the next available hidden CSV filename (.0000.csv, .0001.csv, etc.)"""
    script_dir = os.path.dirname(os.path.abspath(__file__))
    counter = 0
    while True:
        filename = f".{counter:04d}.csv"
        filepath = os.path.join(script_dir, filename)
        if not os.path.exists(filepath):
            return filepath
        counter += 1

def is_hidden(file_path):
    """Check if a file or directory is hidden."""
    name = os.path.basename(file_path)
    
    # Unix/Linux/macOS: hidden if starts with dot
    if name.startswith('.'):
        return True
    
    # Windows: check for hidden attribute
    if sys.platform == 'win32':
        try:
            import ctypes
            FILE_ATTRIBUTE_HIDDEN = 0x2
            attrs = ctypes.windll.kernel32.GetFileAttributesW(file_path)
            if attrs != -1 and (attrs & FILE_ATTRIBUTE_HIDDEN):
                return True
        except:
            pass
    
    return False

def scan_directory_recursively(root_path):
    """Recursively scan all non-hidden files and folders in root_path."""
    results = []
    folders_scanned = 0
    hidden_excluded = 0
    
    root_path = os.path.abspath(root_path)
    
    if not os.path.exists(root_path):
        print(f"Error: Path '{root_path}' does not exist.")
        return results
    
    print(f"Scanning: {root_path}")
    print("Excluding hidden files and folders (starting with '.' or marked hidden)")
    print("=" * 60)
    
    for dirpath, dirnames, filenames in os.walk(root_path, followlinks=False):
        # Skip hidden directories
        if is_hidden(dirpath):
            hidden_excluded += 1
            dirnames.clear()  # Don't traverse into hidden directories
            continue
        
        # Filter out hidden subdirectories from traversal
        original_count = len(dirnames)
        dirnames[:] = [d for d in dirnames if not is_hidden(os.path.join(dirpath, d))]
        hidden_excluded += (original_count - len(dirnames))
        
        folders_scanned += 1
        
        # Process each non-hidden file in the current directory
        for filename in filenames:
            full_path = os.path.join(dirpath, filename)
            
            # Skip hidden files
            if is_hidden(full_path):
                hidden_excluded += 1
                continue
            
            # Skip symlinks to avoid loops
            if os.path.islink(full_path):
                continue
                
            # Get file info
            file_info = get_file_info(full_path)
            results.append(file_info)
            
            # Print progress (show every 100 files)
            if len(results) % 100 == 0:
                print(f"  Processed {len(results)} files...")
    
    # Print summary
    print("\n" + "=" * 60)
    print(f"Scan complete!")
    print(f"  Folders scanned: {folders_scanned}")
    print(f"  Hidden items excluded: {hidden_excluded}")
    print(f"  Total files found: {len(results)}")
    
    return results

def get_file_info(file_path):
    """Analyze a single file and return its type and category."""
    try:
        # Get file size
        size_bytes = os.path.getsize(file_path)
        
        # Get file extension
        ext = os.path.splitext(file_path)[1].lower()
        
        # Get file modification time
        mtime = os.path.getmtime(file_path)
        mtime_str = datetime.fromtimestamp(mtime).strftime('%Y-%m-%d %H:%M:%S')
        
        # Use python-magic to detect MIME type and description from content
        try:
            mime = magic.from_file(file_path, mime=True)
            description = magic.from_file(file_path)
        except Exception:
            # Fallback to mimetypes if magic fails
            mime = mimetypes.guess_type(file_path)[0] or 'application/octet-stream'
            description = f"File type: {ext if ext else 'unknown'}"
        
        # Determine category
        category = None
        
        # First check MIME type mapping
        if mime in CATEGORY_MAP:
            category = CATEGORY_MAP[mime]
        # Then check extension-based mapping
        elif ext in EXTENSION_CATEGORY:
            category = EXTENSION_CATEGORY[ext]
        # Fallback based on MIME type main category
        else:
            main_type = mime.split('/')[0] if '/' in mime else ''
            if main_type == 'text':
                category = 'Text File'
            elif main_type == 'image':
                category = 'Image File'
            elif main_type == 'audio':
                category = 'Audio File'
            elif main_type == 'video':
                category = 'Video File'
            elif main_type == 'application':
                if 'pdf' in mime:
                    category = 'PDF Document'
                elif 'zip' in mime or 'tar' in mime or 'gzip' in mime:
                    category = 'Archive File'
                elif 'excel' in mime or 'spreadsheet' in mime:
                    category = 'Spreadsheet'
                elif 'word' in mime or 'document' in mime:
                    category = 'Word Document'
                else:
                    category = 'Application Binary'
            else:
                category = 'Unknown Type'
        
        # Human-readable size
        size_hr = format_size(size_bytes)
        
        return {
            'file_path': file_path,
            'filename': os.path.basename(file_path),
            'directory': os.path.dirname(file_path),
            'extension': ext,
            'size_bytes': size_bytes,
            'size_human': size_hr,
            'modified_time': mtime_str,
            'mime_type': mime,
            'description': description[:200] if description else '',
            'category': category,
        }
        
    except PermissionError:
        return {
            'file_path': file_path,
            'filename': os.path.basename(file_path),
            'directory': os.path.dirname(file_path),
            'extension': os.path.splitext(file_path)[1].lower(),
            'size_bytes': 0,
            'size_human': '0 B',
            'modified_time': '',
            'mime_type': 'Permission Denied',
            'description': 'Cannot access file',
            'category': 'Access Denied',
            'error': 'Permission denied'
        }
    except Exception as e:
        return {
            'file_path': file_path,
            'filename': os.path.basename(file_path),
            'directory': os.path.dirname(file_path),
            'extension': os.path.splitext(file_path)[1].lower(),
            'size_bytes': 0,
            'size_human': '0 B',
            'modified_time': '',
            'mime_type': 'Error',
            'description': str(e),
            'category': 'Error Reading File',
            'error': str(e)
        }

def format_size(size_bytes):
    """Convert bytes to human readable format."""
    for unit in ['B', 'KB', 'MB', 'GB', 'TB']:
        if size_bytes < 1024.0:
            return f"{size_bytes:.1f} {unit}"
        size_bytes /= 1024.0
    return f"{size_bytes:.1f} PB"

def save_to_csv(results, csv_filepath):
    """Save all extracted data to a CSV file."""
    if not results:
        print("No data to save.")
        return False
    
    # Define CSV columns
    fieldnames = [
        'file_path',
        'directory',
        'filename',
        'extension',
        'category',
        'mime_type',
        'size_bytes',
        'size_human',
        'modified_time',
        'description',
        'error'
    ]
    
    try:
        with open(csv_filepath, 'w', newline='', encoding='utf-8') as csvfile:
            writer = csv.DictWriter(csvfile, fieldnames=fieldnames, extrasaction='ignore')
            writer.writeheader()
            
            for file_info in results:
                # Clean up None values
                row = {k: (v if v is not None else '') for k, v in file_info.items()}
                writer.writerow(row)
        
        file_size = os.path.getsize(csv_filepath)
        print(f"\n✓ Data saved to: {csv_filepath}")
        print(f"  File size: {format_size(file_size)}")
        print(f"  Total rows: {len(results)}")
        return True
        
    except Exception as e:
        print(f"\n✗ Error saving CSV: {e}")
        return False

def print_summary_table(results):
    """Print a summary table of categories to console."""
    categories = defaultdict(lambda: {'count': 0, 'size': 0})
    
    for item in results:
        if 'error' not in item:
            categories[item['category']]['count'] += 1
            categories[item['category']]['size'] += item['size_bytes']
    
    total_files = len(results)
    total_size = sum(item.get('size_bytes', 0) for item in results if 'error' not in item)
    
    print("\n" + "=" * 80)
    print("CATEGORY SUMMARY")
    print("=" * 80)
    print(f"{'Category':<35} {'Count':>10} {'Total Size':>15} {'Percentage':>10}")
    print("-" * 80)
    
    for category, data in sorted(categories.items(), key=lambda x: x[1]['count'], reverse=True):
        percentage = (data['size'] / total_size * 100) if total_size > 0 else 0
        print(f"{category:<35} {data['count']:>10} {format_size(data['size']):>15} {percentage:>9.1f}%")
    
    print("-" * 80)
    print(f"{'TOTAL':<35} {total_files:>10} {format_size(total_size):>15} {'100.0%':>10}")
    print("=" * 80)

def main():
    """Main function - no arguments needed."""
    # Use current directory as root
    root_path = os.getcwd()
    
    print("\n" + "=" * 60)
    print("FILE INFORMATION CATEGORIZER")
    print("=" * 60)
    print(f"Working directory: {root_path}")
    print()
    
    # Scan the directory
    results = scan_directory_recursively(root_path)
    
    if not results:
        print("No non-hidden files found or error accessing directory.")
        return 1
    
    # Generate hidden CSV filename
    csv_filepath = get_next_csv_filename()
    
    # Save to CSV
    save_to_csv(results, csv_filepath)
    
    # Print summary to console
    print_summary_table(results)
    
    print(f"\n✓ Scan completed successfully!")
    print(f"  Hidden CSV file: {csv_filepath}")
    print(f"  Total files analyzed: {len(results)}")
    print("\nTo view the CSV file:")
    print(f"  - On Unix/macOS: ls -la | grep '.csv'")
    print(f"  - On Windows: dir /ah")
    print(f"  - Or open it directly: {csv_filepath}")
    
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\n\nScan interrupted by user.")
        sys.exit(1)
    except Exception as e:
        print(f"\nUnexpected error: {e}")
        sys.exit(1)