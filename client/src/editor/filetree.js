// Project file tree with folders, a main-file marker, and per-item actions.
import { h, clear, icon, menu } from '../dom.js';

export class FileTree {
  /**
   * @param {object} opts
   *   onOpen(path), onAction(action, item) where action ∈ rename|delete|main|download|newFile|newFolder|upload
   */
  constructor(container, { onOpen, onAction }) {
    this.container = container;
    this.onOpen = onOpen;
    this.onAction = onAction;
    this.files = [];
    this.mainFile = null;
    this.active = null;
    this.canEdit = false;
    this.collapsed = new Set(JSON.parse(localStorage.getItem('rootex.collapsed') || '[]'));
    this.viewers = {}; // path -> [user]
  }

  update({ files, mainFile, active, canEdit, viewers }) {
    if (files) this.files = files;
    if (mainFile !== undefined) this.mainFile = mainFile;
    if (active !== undefined) this.active = active;
    if (canEdit !== undefined) this.canEdit = canEdit;
    if (viewers) this.viewers = viewers;
    this.render();
  }

  build() {
    const root = { name: '', path: '', type: 'dir', children: [] };
    const dirs = new Map([['', root]]);
    for (const f of this.files) {
      const parentPath = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
      const node = { ...f, name: f.path.split('/').pop(), children: [] };
      if (f.type === 'dir') dirs.set(f.path, node);
      (dirs.get(parentPath) || root).children.push(node);
    }
    const sort = (n) => {
      n.children.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === 'dir' ? -1 : 1));
      n.children.forEach(sort);
    };
    sort(root);
    return root;
  }

  render() {
    const root = this.build();
    const list = h('ul', { class: 'tree', role: 'tree' });
    const add = (node, depth, parentEl) => {
      for (const child of node.children) {
        const isDir = child.type === 'dir';
        const open = isDir && !this.collapsed.has(child.path);
        const viewers = this.viewers[child.path] || [];
        const more = h('button', { class: 'icon-btn tree-more', 'aria-label': `Actions for ${child.name}`, tabIndex: -1 }, icon('more', 14));
        const row = h('div', {
          class: `tree-row ${this.active === child.path ? 'active' : ''}`,
          style: { paddingLeft: `${8 + depth * 14}px` },
          title: child.path,
          tabIndex: 0,
          role: 'treeitem',
          'aria-expanded': isDir ? String(open) : undefined,
          onclick: (e) => {
            if (e.target.closest('.tree-more')) return;
            if (isDir) this.toggle(child.path); else this.onOpen(child.path);
          },
          onkeydown: (e) => { if (e.key === 'Enter') row.click(); },
          oncontextmenu: (e) => { e.preventDefault(); this.showMenu(more, child); },
        },
        isDir ? h('span', { class: `chev ${open ? 'open' : ''}` }, icon('chevron', 12)) : h('span', { class: 'chev' }),
        icon(isDir ? (open ? 'folder-open' : 'folder') : 'file', 15),
        h('span', { class: 'tree-name' }, child.name),
        child.path === this.mainFile && h('span', { class: 'main-badge', title: 'Main document (compiled)' }, icon('star', 11)),
        h('span', { class: 'tree-viewers' }, viewers.slice(0, 3).map((u) => h('span', { class: 'dot', title: `${u.name} is here`, style: { background: u.color } }))),
        more);
        more.addEventListener('click', (e) => { e.stopPropagation(); this.showMenu(more, child); });
        const li = h('li', {}, row);
        parentEl.append(li);
        if (isDir && open) {
          const ul = h('ul', { role: 'group' });
          li.append(ul);
          add(child, depth + 1, ul);
        }
      }
    };
    add(root, 0, list);
    clear(this.container, list);
  }

  toggle(path) {
    if (this.collapsed.has(path)) this.collapsed.delete(path); else this.collapsed.add(path);
    localStorage.setItem('rootex.collapsed', JSON.stringify([...this.collapsed]));
    this.render();
  }

  showMenu(anchor, item) {
    const isDir = item.type === 'dir';
    const e = this.canEdit;
    menu(anchor, [
      !isDir && { label: 'Open', icon: 'file', onClick: () => this.onOpen(item.path) },
      !isDir && item.path.endsWith('.tex') && e && item.path !== this.mainFile &&
        { label: 'Set as main document', icon: 'star', onClick: () => this.onAction('main', item) },
      isDir && e && { label: 'New file here', icon: 'file-plus', onClick: () => this.onAction('newFile', item) },
      isDir && e && { label: 'New folder here', icon: 'folder-plus', onClick: () => this.onAction('newFolder', item) },
      isDir && e && { label: 'Upload here', icon: 'upload', onClick: () => this.onAction('upload', item) },
      !isDir && { label: 'Download', icon: 'download', onClick: () => this.onAction('download', item) },
      e && '-',
      e && { label: 'Rename or move', icon: 'edit', onClick: () => this.onAction('rename', item) },
      e && { label: 'Delete', icon: 'trash', danger: true, onClick: () => this.onAction('delete', item) },
    ]);
  }
}
