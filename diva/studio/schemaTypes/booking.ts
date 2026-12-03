import {defineArrayMember, defineField, defineType} from 'sanity'

export const bookingSettings = defineType({
  name: 'bookingSettings',
  title: 'Bokning',
  type: 'document',
  fields: [
    defineField({name: 'intro', title: 'Introduktion', type: 'text', rows: 3}),
    defineField({
      name: 'services',
      title: 'Tider som går att boka',
      description: 'Namn, text och pris visas både i bokningen och på prissidan.',
      type: 'array',
      of: [
        defineArrayMember({
          type: 'object',
          fields: [
            defineField({name: 'serviceId', title: 'Id', type: 'string'}),
            defineField({name: 'name', title: 'Namn', type: 'string'}),
            defineField({name: 'category', title: 'Kategori', type: 'string'}),
            defineField({name: 'minutes', title: 'Minuter', type: 'number'}),
            defineField({name: 'priceLabel', title: 'Pris som visas', description: 'Till exempel 690 kr eller Pris efter bedömning.', type: 'string'}),
            defineField({name: 'priceNote', title: 'Förklaring under priset', description: 'Till exempel ordinarie pris eller vad som ingår.', type: 'text', rows: 2}),
            defineField({name: 'summary', title: 'Kort text', type: 'text', rows: 2}),
            defineField({name: 'details', title: 'Mer information', type: 'text', rows: 4}),
            defineField({name: 'page', title: 'Läs mer-länk', type: 'string'}),
            defineField({
              name: 'group',
              title: 'Grupp',
              type: 'string',
              options: {
                list: [
                  {title: 'Vanliga tider', value: 'vanlig'},
                  {title: 'Fler tider', value: 'mer'},
                ],
              },
            }),
          ],
          preview: {select: {title: 'name', subtitle: 'priceLabel'}},
        }),
      ],
    }),
  ],
})
