using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Whether the workspace makes images, who makes them, and what one costs.
/// </summary>
[Serializable]
public record AssistantImagesStatus : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The shapes an image can be made in.
    /// </summary>
    [JsonPropertyName("aspects")]
    public IEnumerable<ImageAspect> Aspects { get; set; } = new List<ImageAspect>();

    /// <summary>
    /// Whether images can be made: the workspace brought its own image provider, or the server has an image model. Clients hide images otherwise.
    /// </summary>
    [JsonPropertyName("available")]
    public required bool Available { get; set; }

    /// <summary>
    /// How many of the day's requests images of the server's model may take: the day's limit, but none while the workspace's plan is on trial. Under `requestCost`, the workspace makes no image with it (AssistantQuotaExceeded). It bounds nothing while `source` is `workspace`.
    /// </summary>
    [JsonPropertyName("dailyLimit")]
    public required int DailyLimit { get; set; }

    /// <summary>
    /// The longest description an image is made from, in UTF-16 code units.
    /// </summary>
    [JsonPropertyName("maxPromptLength")]
    public required int MaxPromptLength { get; set; }

    /// <summary>
    /// On a server that bills, the month of the server's images. Null elsewhere, and while `source` is `workspace`.
    /// </summary>
    [JsonPropertyName("month")]
    public AssistantMonth? Month { get; set; }

    /// <summary>
    /// Why images are off when the server could make them, or null.
    /// </summary>
    [JsonPropertyName("reason")]
    public AssistantOffReason? Reason { get; set; }

    /// <summary>
    /// How many of the day's requests an image costs: 0 when `source` is `workspace`.
    /// </summary>
    [JsonPropertyName("requestCost")]
    public required int RequestCost { get; set; }

    /// <summary>
    /// Who makes the images, or null when nobody does (`available` false).
    /// </summary>
    [JsonPropertyName("source")]
    public AssistantImageSource? Source { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
