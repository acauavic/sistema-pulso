// Quem faz o pulso.news: aparece em /equipe, assina e revisa matérias. Só entra aqui o que a pessoa confirmou (formação, cargo, registro):
// o Google e o leitor de saúde conferem. Pessoa nova = uma entrada; `slug` não muda depois de publicado (é o endereço da página dela).
const TEAM = [
  { slug: 'ane-karoline-ranzi', name: 'Ane Karoline Ranzi', role: 'Medicina', areas: ['Saúde', 'Medicina'],
    bio: 'Formada em medicina pela Universidad de Buenos Aires. Faz parte da equipe do Pulso.', alumniOf: 'Universidad de Buenos Aires' },
  { slug: 'matheus-belo', name: 'Matheus Belo', role: 'Negócios digitais e vendas online', areas: ['Negócios digitais', 'Vendas online'],
    bio: 'Especialista em negócios digitais e vendas online. Faz parte da equipe do Pulso.' },
  { slug: 'acaua-santos', name: 'Acauã Santos', role: 'Tecnologia e inteligência artificial', areas: ['Tecnologia', 'Desenvolvimento de software', 'Inteligência artificial'],
    bio: 'Especialista em tecnologia, desenvolvimento e inteligência artificial. Faz parte da equipe do Pulso.' },
];
const get = (slug) => TEAM.find((p) => p.slug === slug) || null;
module.exports = { TEAM, get };
