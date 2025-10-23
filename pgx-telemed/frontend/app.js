async function interpret() {
  const g = {
    rs4244285: document.getElementById('rs4244285').value.trim() || 'G/A',
    rs4986893: document.getElementById('rs4986893').value.trim() || 'G/G',
    rs12248560: document.getElementById('rs12248560').value.trim() || 'C/T',
  };
  const mode = (document.querySelector('input[name="mode"]:checked')?.value || 'rule');
  const body = { gene: 'CYP2C19', mode, genotypes: g, metadata: {} };
  const res = await fetch('/api/v1/interpret', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify(body)
  });
  const data = await res.json();
  const out = document.getElementById('output');
  const pre = document.getElementById('json');
  const cards = document.getElementById('cards');
  pre.textContent = JSON.stringify(data, null, 2);
  cards.innerHTML = '';
  for (const [drug, text] of Object.entries(data.recommendations)) {
    const div = document.createElement('div');
    div.className = 'rec';
    div.innerHTML = `<h3>${drug}</h3><p>${text}</p>`;
    cards.appendChild(div);
  }
  out.style.display = 'block';
}
document.getElementById('run').addEventListener('click', interpret);
