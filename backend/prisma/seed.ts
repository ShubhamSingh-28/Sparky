import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding database with knowledge articles...");

  const articles = [
    {
      topic: "store_overview",
      content: "SparkCart is a premium eco-friendly store specializing in sustainable kitchenware, home decor, and zero-waste lifestyle products. Founded in 2024, our mission is to make daily sustainable choices accessible and beautiful. We source our materials ethically and ensure all packaging is 100% compostable or recyclable.",
    },
    {
      topic: "shipping_policy",
      content: "We ship to the USA, Canada, UK, Australia, and EU countries. Shipping times are: Domestic (USA): 3-5 business days; International: 7-14 business days. Rates: Standard shipping is free for orders over $50. For orders under $50, shipping is $5. Express shipping is available for $15 (1-2 business days, domestic only). All orders are shipped from our warehouse in Austin, Texas within 24 hours of placement.",
    },
    {
      topic: "return_policy",
      content: "We offer a 30-day hassle-free return policy. To be eligible for a return, your item must be unused, unwashed, and in the same condition that you received it, with its original packaging. Refunds are processed to the original payment method within 5-7 business days of receiving the returned item. Return shipping is free for domestic (USA) orders; international customers are responsible for return shipping costs.",
    },
    {
      topic: "support_hours",
      content: "Our customer support team is here to help! Support Hours: Monday to Friday, 9:00 AM - 6:00 PM EST. We are closed on weekends and federal holidays. Contacts: Email us at support@sparkcart.com or call us at 1-800-555-0199. For urgent matters outside of support hours, please leave a message, and we will get back to you first thing on the next business day.",
    },
    {
      topic: "order_tracking",
      content: "Once your order is shipped, you will receive an email with a tracking link. You can also track your order on our website under the 'Track Order' page by entering your Order ID and email address. If you do not receive a tracking email within 48 hours of placing your order, please reach out to our support team.",
    }
  ];

  for (const article of articles) {
    await prisma.knowledgeArticle.upsert({
      where: { topic: article.topic },
      update: { content: article.content },
      create: article,
    });
  }

  console.log("Database successfully seeded!");
}

main()
  .catch((e) => {
    console.error("Error seeding database:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
