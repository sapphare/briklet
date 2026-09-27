import type { TextContent } from '../types';

/**
 * Pre-installed sample texts — one short public-domain passage per default
 * language, so a fresh install has something to read and annotate right away.
 * No pre-annotations: the vocabulary starts empty and the user practices by
 * annotating the sample. Content is famous public-domain material (Aesop,
 * Cervantes, La Fontaine, Grimms, Pushkin, Rumi, the Thousand and One Nights,
 * Dante — all well past copyright).
 *
 * Only seeded into FRESH state (createDefaultState); existing saved states and
 * imported backups keep their own texts (imports replace the samples).
 */
export const sampleTexts: Omit<TextContent, 'id' | 'createdAt' | 'updatedAt'>[] = [
  {
    title: 'Sample: The North Wind and the Sun',
    language: 'en',
    content:
      'The North Wind and the Sun were disputing which was the stronger, when a traveler came along wrapped in a warm cloak. They agreed that the one who first succeeded in making the traveler take his cloak off should be considered stronger than the other. Then the North Wind blew as hard as he could, but the more he blew the more closely did the traveler fold his cloak around him; and at last the North Wind gave up the attempt. Then the Sun shined out warmly, and immediately the traveler took off his cloak. And so the North Wind was obliged to confess that the Sun was the stronger of the two.',
  },
  {
    title: 'Ejemplo: El Quijote — comienzo',
    language: 'es',
    content:
      'En un lugar de la Mancha, de cuyo nombre no quiero acordarme, no ha mucho tiempo que vivía un hidalgo de los de lanza en astillero, adarga antigua, rocín flaco y galgo corredor. Una olla de algo más vaca que carnero, salpicón las más noches, duelos y quebrantos los sábados, lentejas los viernes, algún palomino de añadidura los domingos, consumían las tres partes de su hacienda.',
  },
  {
    title: 'Exemple : Le corbeau et le renard',
    language: 'fr',
    content:
      'Maître Corbeau, sur un arbre perché, tenait en son bec un fromage. Maître Renard, par l\u2019odeur alléché, lui tint à peu près ce langage : « Hé ! bonjour, Monsieur du Corbeau. Que vous êtes joli ! que vous me semblez beau ! Sans mentir, si votre ramage se rapporte à votre plumage, vous êtes le Phénix des hôtes de ces bois. »',
  },
  {
    title: 'Beispiel: Der Froschkönig — Anfang',
    language: 'de',
    content:
      'In den alten Zeiten, wo das Wünschen noch geholfen hat, lebte ein König, dessen Töchter waren alle schön, aber die jüngste war so schön, dass die Sonne selber, die doch so vieles gesehen hat, sich verwunderte, so oft sie ihr ins Gesicht schien. Nahe bei dem Schlosse des Königs lag ein großer dunkler Wald, und in dem Walde unter einer alten Linde war ein Brunnen.',
  },
  {
    title: 'Пример: У лукоморья (Пушкин)',
    language: 'ru',
    content:
      'У лукоморья дуб зелёный;\nЗлатая цепь на дубе том:\nИ днём и ночью кот учёный\nВсё ходит по цепи кругом;\nИдёт направо — песнь заводит,\nНалево — сказку говорит.\nТам чудеса: там леший бродит,\nРусалка на ветвях сидит.',
  },
  {
    title: 'نمونه: آغاز مثنوی (مولانا)',
    language: 'fa',
    content:
      'بشنو این نی چون شکایت می‌کند\nاز جدایی‌ها حکایت می‌کند\nکز نیستان تا مرا ببریده‌اند\nدر نفیرم مرد و زن نالیده‌اند',
  },
  {
    title: 'مثال: بداية ألف ليلة وليلة',
    language: 'ar',
    content:
      'حُكي، والله أعلم، أنه كان فيما مضى من قديم الزمان وسالف العصر والأوان، ملك من ملوك ساسان في جزائر الهند والصين، صاحب جيوش وأعوان وخَدَم وحُشّاد، وله ولدان أحدهما كبير والآخر صغير، وكانا فارسين شجاعين، وكان الأكبر قد ملك البلاد وحكم العباد، وأحبّه أهل مملكته، واسمه شهريار، وأمّا أخوه الأصغر فاسمه شاه زمان، وكان ملك سمرقند العجم.',
  },
  {
    title: 'Esempio: L\u2019Inferno — inizio',
    language: 'it',
    content:
      'Nel mezzo del cammin di nostra vita mi ritrovai per una selva oscura, ché la diritta via era smarrita. Ahi quanto a dir qual era è cosa dura esta selva selvaggia e aspra e forte che nel pensier rinova la paura! Tant\u2019è amara che poco è più morte; ma per trattar del ben ch\u2019i\u2019 vi trovai, dirò de l\u2019altre cose ch\u2019i\u2019 v\u2019ho scorte.',
  },
];
