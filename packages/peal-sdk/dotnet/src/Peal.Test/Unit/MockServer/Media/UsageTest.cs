using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Media;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class UsageTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "drafts": [
                "drafts",
                "drafts"
              ],
              "scheduled": [
                "scheduled",
                "scheduled"
              ],
              "draftArticles": [
                "draftArticles",
                "draftArticles"
              ],
              "scheduledArticles": [
                "scheduledArticles",
                "scheduledArticles"
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/mediaId/usage")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Media.UsageAsync(new UsageMediaRequest { MediaId = "mediaId" });
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "drafts": [
                "019a5b12-7d3e-7a40-9f61-4c2e8b0d5a17"
              ],
              "scheduled": [
                "019a5b18-1e6f-7c22-b3a9-7d4f0e2c6b85"
              ],
              "draftArticles": [
                "draftArticles"
              ],
              "scheduledArticles": [
                "019a5a41-2b9c-7d06-8c3e-5e7f1a2b4d98"
              ]
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/media/mediaId/usage")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Media.UsageAsync(new UsageMediaRequest { MediaId = "mediaId" });
        JsonAssert.AreEqual(response, mockResponse);
    }
}
